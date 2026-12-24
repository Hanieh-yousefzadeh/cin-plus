"""Preview or fill empty local series IMDb ratings from a CIN+ XLSX workbook."""

import argparse
import json
import subprocess
from decimal import Decimal, InvalidOperation
from pathlib import Path

from series_workbook import read_series


def parse_rating(value, value_type=None):
    if not value.strip():
        return None
    if value_type in {"b", "e", "d"}:
        raise ValueError("Expected a numeric IMDb rating")
    try:
        rating = Decimal(value.strip().replace("٫", "."))
    except InvalidOperation as error:
        raise ValueError("Expected a numeric IMDb rating") from error
    if not rating.is_finite() or not 1 <= rating <= 10:
        raise ValueError("IMDb rating must be between 1 and 10")
    number = float(rating)
    # Numeric Excel cells and PostgreSQL Float both use binary double precision.
    # Text cells must retain their supplied decimal digits.
    if value_type != "n" and Decimal(str(number)) != rating:
        raise ValueError("IMDb rating exceeds the database field's precision")
    return number


NODE = r"""
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {getDatabase, disconnectDatabase} from './apps/api/src/database.ts';
const {rows, apply, expected} = JSON.parse(readFileSync(0,'utf8'));
const url = new URL(process.env.DATABASE_URL);
if (url.protocol !== 'postgresql:' || url.host !== '127.0.0.1:55432'
  || url.username !== 'cin_plus_dev' || url.pathname !== '/cin_plus_dev' || url.search || url.hash) {
  throw Error('Local cin_plus_dev database required');
}
const db = getDatabase();
const all = client => client.catalogItem.findMany({orderBy:{id:'asc'}});
let expectedState, committed = false;
try {
  const report = await db.$transaction(async tx => {
    if (!apply) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [target] = await tx.$queryRawUnsafe('SELECT current_database() AS name, current_user AS role');
    if (target.name !== 'cin_plus_dev' || target.role !== 'cin_plus_dev') throw Error('Wrong database');
    const before = await all(tx);
    const byId = new Map(before.map(row => [row.id, row]));
    const report = rows.map(row => {
      const current = byId.get(row.id);
      if (!current || current.kind !== 'series' || current.deleted_at || current.title !== row.title) {
        return {...row, status:'identity_mismatch'};
      }
      const dbRating = current.imdb_score;
      const status = row.invalid ? 'invalid' : row.rating === null ? 'blank_workbook'
        : dbRating === row.rating ? 'already_correct'
        : dbRating !== null ? 'preserved_existing' : 'fillable';
      return {...row, dbRating, status};
    });
    const pending = new Map(report.filter(row => row.status === 'fillable').map(row => [row.id, row.rating]));
    if (!apply) return report;
    if (pending.size !== expected || report.some(row => ['invalid','identity_mismatch'].includes(row.status))) {
      throw Error('Preflight changed or contains invalid rows. Run a fresh preview.');
    }
    expectedState = before.map(row => pending.has(row.id) ? {...row,imdb_score:pending.get(row.id)} : row);
    for (const [id,imdb_score] of pending) {
      const result = await tx.catalogItem.updateMany({
        where:{id,kind:'series',deleted_at:null,imdb_score:null}, data:{imdb_score},
      });
      if (result.count !== 1) throw Error('Rating update did not match exactly one row: ' + id);
    }
    if (!same(await all(tx),expectedState)) throw Error('Pre-commit verification failed');
    return report.map(row => pending.has(row.id) ? {...row,status:'updated',after:pending.get(row.id)} : row);
  },{isolationLevel:'Serializable',timeout:60000});
  committed = apply;
  if (apply && !same(await all(db),expectedState)) throw Error('Post-commit verification failed');
  console.log(JSON.stringify({applied:apply,rows:report}));
} catch (error) {
  console.error((committed ? 'Committed; verification failed: ' : 'No confirmed commit: ')
    + (error.code ?? error.message));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--apply", action="store_true", help="Apply eligible rows in one transaction")
    parser.add_argument("--expect-updates", type=int, help="Number of eligible rows in the reviewed preview")
    args = parser.parse_args()
    if args.apply and (args.expect_updates is None or args.expect_updates < 1):
        parser.error("--apply requires a positive --expect-updates count from the reviewed preview")
    rows = read_series(args.workbook, {"امتیاز imdb", "imdb rating", "imdb score"})
    for row in rows:
        try:
            row["rating"] = parse_rating(row["value"], row["value_type"])
        except ValueError as error:
            row["invalid"] = str(error)
    payload = {"rows": rows, "apply": args.apply, "expected": args.expect_updates}
    subprocess.run(["node", "--env-file=.env", "--input-type=module", "-e", NODE],
                   input=json.dumps(payload).encode("ascii"),
                   cwd=Path(__file__).resolve().parents[3], check=True)


if __name__ == "__main__":
    main()
