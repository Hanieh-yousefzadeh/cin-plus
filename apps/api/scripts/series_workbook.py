"""Read a CIN+ series sheet by column headers using Python's standard library."""

import io
import posixpath
import re
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"

def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).casefold()
                    .translate(str.maketrans("يك", "یک")).replace("\u200c", " ").split())


def read_series(workbook, field_headers):
    with zipfile.ZipFile(io.BytesIO(workbook.read_bytes())) as book:
        def xml(path):
            return ET.fromstring(book.read(path))

        sheets = xml("xl/workbook.xml").findall("s:sheets/s:sheet", NS)
        wanted = [s for s in sheets if normalize(s.get("name", "")) in {"سریال ها", "series"}]
        if len(wanted) != 1:
            raise ValueError("Expected exactly one series sheet")
        relationships = {r.get("Id"): r for r in xml("xl/_rels/workbook.xml.rels")}
        link = relationships[wanted[0].get(REL)]
        target = link.get("Target")
        if link.get("TargetMode") == "External" or not target:
            raise ValueError("Invalid series worksheet")
        path = target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
        if not re.fullmatch(r"xl/worksheets/[^/]+\.xml", path):
            raise ValueError("Invalid series worksheet path")
        shared = []
        if "xl/sharedStrings.xml" in book.namelist():
            shared = ["".join(t.text or "" for t in s.findall(".//s:t", NS))
                      for s in xml("xl/sharedStrings.xml").findall("s:si", NS)]

        def value(cell):
            if cell.find("s:f", NS) is not None:
                raise ValueError(f"Formula in import cell {cell.get('r')}")
            kind = cell.get("t")
            text = cell.findtext("s:v", default="", namespaces=NS)
            if kind == "s":
                return shared[int(text)]
            if kind == "inlineStr":
                return "".join(t.text or "" for t in cell.findall(".//s:t", NS))
            return text

        records = xml(path).findall("s:sheetData/s:row", NS)
        if not records:
            raise ValueError("Series sheet is empty")
        header = {c.get("r").rstrip("0123456789"): normalize(value(c))
                  for c in records[0].findall("s:c", NS)}
        aliases = ({"نام", "title"}, {"شناسهٔ کاتالوگ", "شناسه کاتالوگ", "catalog id"},
                   field_headers)
        columns = []
        for names in aliases:
            matching = [column for column, name in header.items() if name in names]
            if len(matching) != 1:
                raise ValueError("Expected unique title, Catalog ID, and metadata columns")
            columns.append(matching[0])

        rows, seen = [], set()
        for row in records[1:]:
            cells = {c.get("r").rstrip("0123456789"): c for c in row.findall("s:c", NS)}
            title, raw_id, raw = (value(cells[k]) if k in cells else "" for k in columns)
            if not (title or raw_id or raw):
                continue
            ident = str(uuid.UUID(raw_id.strip()))
            if ident in seen or not title.strip():
                raise ValueError(f"Missing title or duplicate Catalog ID at row {row.get('r')}")
            seen.add(ident)
            field_cell = cells.get(columns[2])
            value_type = field_cell.get("t", "n") if field_cell is not None else None
            rows.append({"id": ident, "title": title, "row": row.get("r"), "value": raw,
                         "value_type": value_type})
        return rows
