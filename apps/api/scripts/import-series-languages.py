"""Preview or fill empty local series languages from a CIN+ XLSX workbook."""

import argparse
import json
import re
import subprocess
from pathlib import Path

from series_workbook import normalize, read_series as read_series_sheet

LANGUAGE_HEADERS = {"زبان اصلی", "original language", "language"}

ALIASES = {
    "انگلیسی": "en", "english": "en", "فارسی": "fa", "persian": "fa", "farsi": "fa",
    "کره ای": "ko", "korean": "ko", "ژاپنی": "ja", "japanese": "ja",
    "چینی": "zh", "chinese": "zh", "ماندارین": "cmn", "mandarin": "cmn",
    "کانتونی": "yue", "cantonese": "yue", "اسپانیایی": "es", "spanish": "es",
    "آلمانی": "de", "german": "de", "فرانسوی": "fr", "french": "fr",
    "عربی": "ar", "arabic": "ar", "ترکی": "tr", "turkish": "tr",
    "ایتالیایی": "it", "italian": "it", "روسی": "ru", "russian": "ru",
    "پرتغالی": "pt", "portuguese": "pt", "هندی": "hi", "hindi": "hi",
}


def language_codes(text):
    result = []
    for label in re.split(r"[,،;؛]", text):
        label = normalize(label)
        code = ALIASES.get(label, label)
        if not re.fullmatch(r"[a-z]{2,3}(?:-[a-z0-9]{2,8})*", code):
            raise ValueError(f"Unrecognized language label: {label!r}")
        if code not in result:
            result.append(code)
    return result


def read_series(workbook):
    rows = read_series_sheet(workbook, LANGUAGE_HEADERS)
    for record in rows:
        raw = record.pop("value")
        record.pop("value_type")
        record["language"] = raw
        try:
            record["codes"] = language_codes(raw) if raw.strip() else []
        except ValueError as error:
            record["invalid"] = str(error)
    return rows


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
const known = new Intl.DisplayNames('en', {type:'language', fallback:'none'});
function validCode(code) {
  try {
    return !['und','mul','zxx'].includes(code) && Boolean(known.of(code));
  } catch {
    return false;
  }
}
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
      const dbLanguages = current.languages;
      const codes = row.codes ?? [];
      const invalid = row.invalid || codes.some(code => !validCode(code));
      const status = invalid ? 'invalid' : !codes.length ? 'blank_workbook'
        : same([...dbLanguages].sort(), [...codes].sort()) ? 'already_correct'
        : dbLanguages.length ? 'preserved_existing' : 'fillable';
      return {...row, dbLanguages, status};
    });
    const pending = new Map(report.filter(row => row.status === 'fillable').map(row => [row.id,row.codes]));
    if (!apply) return report;
    if (pending.size !== expected || report.some(row => ['invalid','identity_mismatch'].includes(row.status))) {
      throw Error('Preflight changed or contains invalid rows. Run a fresh preview.');
    }
    expectedState = before.map(row => pending.has(row.id) ? {...row,languages:pending.get(row.id)} : row);
    for (const [id,languages] of pending) {
      const result = await tx.catalogItem.updateMany({
        where:{id,kind:'series',deleted_at:null,languages:{isEmpty:true}}, data:{languages},
      });
      if (result.count !== 1) throw Error('Language update did not match exactly one row: ' + id);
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
    payload = {"rows": read_series(args.workbook), "apply": args.apply, "expected": args.expect_updates}
    subprocess.run(["node", "--env-file=.env", "--input-type=module", "-e", NODE],
                   input=json.dumps(payload).encode("ascii"),
                   cwd=Path(__file__).resolve().parents[3], check=True)


if __name__ == "__main__":
    main()
