"""Fill the highlighted cells of the user's AMR (.xlsx) and BRSR (.docx)
templates without touching anything else in the file.

Both files are edited at the XML level inside the zip: re-saving them with a
spreadsheet / document library would drop the logo image, the reviewer
comments and the cell colours. Only the cells named in the maps below change;
every other cell keeps the text the template has, for people to fill by hand.
"""

from __future__ import annotations

import io
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

TEMPLATE_DIR = Path(__file__).resolve().parents[1] / "report_templates"
AMR_TEMPLATE = TEMPLATE_DIR / "amr_template.xlsx"
BRSR_TEMPLATE = TEMPLATE_DIR / "brsr_template.docx"


class TemplateError(RuntimeError):
    """The template no longer has the cells the report fills."""


def _rewrite_zip(src: Path, changes: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with (
        zipfile.ZipFile(src) as zin,
        zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout,
    ):
        for item in zin.infolist():
            data = changes.get(item.filename)
            zout.writestr(item, data if data is not None else zin.read(item.filename))
    return out.getvalue()


# ------------------------------- xlsx (AMR) -------------------------------


def _sheet_path(z: zipfile.ZipFile, sheet_name: str) -> str:
    wb = z.read("xl/workbook.xml").decode("utf-8")
    m = re.search(
        r'<sheet\b[^>]*\bname="' + re.escape(escape(sheet_name)) + r'"[^>]*>', wb
    )
    if not m:
        raise TemplateError(f"sheet {sheet_name!r} not found in the AMR template")
    rid = re.search(r'r:id="([^"]+)"', m.group(0))
    rels = z.read("xl/_rels/workbook.xml.rels").decode("utf-8")
    for rel in re.findall(r"<Relationship\b[^>]*>", rels):
        if f'Id="{rid.group(1)}"' in rel:
            target = re.search(r'Target="([^"]+)"', rel).group(1)
            return target.lstrip("/") if target.startswith("/") else "xl/" + target
    raise TemplateError(f"sheet {sheet_name!r} has no part in the AMR template")


def fill_xlsx(
    src: Path, sheet_name: str, cells: dict[str, float | str | None]
) -> bytes:
    """Write numbers / text into existing cells of one sheet, keeping each
    cell's style (fill colour, border, number format)."""
    with zipfile.ZipFile(src) as z:
        part = _sheet_path(z, sheet_name)
        xml = z.read(part).decode("utf-8")
    for ref, value in cells.items():
        if value is None:
            continue
        pat = re.compile(
            r'<c r="' + ref + r'"((?:\s[^>]*?)?)(?:/>|>.*?</c>)', re.DOTALL
        )
        m = pat.search(xml)
        if not m:
            raise TemplateError(f"cell {ref} not found on {sheet_name!r}")
        attrs = re.sub(r'\st="[^"]*"', "", m.group(1)).rstrip("/").rstrip()
        if isinstance(value, (int, float)):
            new = f'<c r="{ref}"{attrs} t="n"><v>{value!r}</v></c>'
        else:
            new = (
                f'<c r="{ref}"{attrs} t="inlineStr"><is><t xml:space="preserve">'
                f"{escape(str(value))}</t></is></c>"
            )
        xml = xml[: m.start()] + new + xml[m.end() :]
    return _rewrite_zip(src, {part: xml.encode("utf-8")})


# ------------------------------- docx (BRSR) ------------------------------

_TAG = re.compile(r"<(/?)w:(tbl|tr|tc)\b[^>]*?(/?)>")


class _Node:
    __slots__ = ("children", "end", "kind", "start")

    def __init__(self, kind: str, start: int):
        self.kind, self.start, self.end, self.children = kind, start, -1, []


def _body_tables(xml: str) -> list[_Node]:
    """Top-level tables of the document body, each with its rows and cells
    (nested tables are kept inside their cell, as python-docx counts them)."""
    root = _Node("root", 0)
    stack = [root]
    for m in _TAG.finditer(xml):
        closing, kind, selfclose = m.group(1), m.group(2), m.group(3)
        if selfclose:
            continue
        if not closing:
            node = _Node(kind, m.start())
            stack[-1].children.append(node)
            stack.append(node)
        else:
            node = stack.pop()
            if node.kind != kind:
                raise TemplateError("BRSR template XML is not well formed")
            node.end = m.end()
    return [n for n in root.children if n.kind == "tbl"]


def _cell_text(xml: str, tc: _Node) -> str:
    return "".join(
        re.findall(r"<w:t(?:\s[^>]*)?>([^<]*)</w:t>", xml[tc.start : tc.end])
    )


def _set_cell_text(cell_xml: str, text: str) -> str:
    """Replace the text of a table cell, keeping its properties, the first
    paragraph's properties and the first run's font."""
    tc_open = re.match(r"<w:tc\b[^>]*>", cell_xml).group(0)
    # A written cell stands alone: the template merges some figure cells
    # vertically (water sources), which would hide every value but the first.
    tcpr = re.sub(r"<w:vMerge[^>]*/>", "", _element(cell_xml, "w:tcPr", len(tc_open)))
    p = re.search(r"<w:p\b[^>]*?(?:/>|>.*?</w:p>)", cell_xml, re.DOTALL)
    p_xml = p.group(0) if p else "<w:p/>"
    p_open = re.match(r"<w:p\b[^>]*?/?>", p_xml).group(0).replace("/>", ">")
    ppr = _element(p_xml, "w:pPr", len(p_open))
    run = re.search(r"<w:r\b(?:\s[^>]*)?>", p_xml)
    rpr = _element(p_xml, "w:rPr", run.end()) if run else ""
    if not rpr and ppr:
        # an empty paragraph keeps its font in the paragraph mark
        i = ppr.find("<w:rPr")
        rpr = _element(ppr, "w:rPr", i) if i >= 0 else ""
    return (
        tc_open
        + tcpr
        + p_open
        + ppr
        + f'<w:r>{_plain_rpr(rpr)}<w:t xml:space="preserve">{escape(text)}</w:t></w:r>'
        + "</w:p></w:tc>"
    )


def _element(xml: str, tag: str, at: int) -> str:
    """The element <tag> starting at index `at` (after whitespace), with its
    nested same-name elements (tracked changes nest a tcPr inside a tcPr)."""
    m = re.compile(r"\s*<" + tag + r"(?:\s[^>]*)?(/?)>").match(xml, at)
    if not m:
        return ""
    start = m.end() - len(m.group(0).lstrip())
    if m.group(1):
        return xml[start : m.end()]
    depth, pos = 1, m.end()
    tags = re.compile(r"<(/?)" + tag + r"(?:\s[^>]*)?(/?)>")
    while depth:
        t = tags.search(xml, pos)
        if t is None:
            raise TemplateError(f"unclosed {tag} in the BRSR template")
        if not t.group(2):
            depth += -1 if t.group(1) else 1
        pos = t.end()
    return xml[start:pos]


def _plain_rpr(rpr: str) -> str:
    """Run properties without revision marks (only a paragraph mark may
    carry w:ins / w:del, and *Change elements describe an old format)."""
    if not rpr:
        return ""
    for tag in ("w:rPrChange",):
        while (i := rpr.find("<" + tag)) >= 0:
            rpr = rpr[:i] + rpr[i + len(_element(rpr, tag, i)) :]
    return re.sub(r"<w:(ins|del|moveFrom|moveTo)\b[^>]*/>", "", rpr)


def fill_docx(
    src: Path,
    cells: list[tuple[int, int, int, str]],
    checks: list[tuple[int, int, int, str]],
) -> bytes:
    """cells: (table, row, cell, text) — cell counts the row's <w:tc>
    elements (a merged cell is one). checks: the same address and a piece of
    text the template must have there, so a changed template fails loudly
    instead of writing figures into the wrong rows."""
    with zipfile.ZipFile(src) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    tables = _body_tables(xml)

    def tc_at(t: int, r: int, c: int) -> _Node:
        try:
            row = [n for n in tables[t].children if n.kind == "tr"][r]
            return [n for n in row.children if n.kind == "tc"][c]
        except IndexError as exc:
            raise TemplateError(f"BRSR template has no cell {t}/{r}/{c}") from exc

    for t, r, c, expect in checks:
        if expect.lower() not in _cell_text(xml, tc_at(t, r, c)).lower():
            raise TemplateError(
                f"BRSR template changed: expected {expect!r} in table {t} row {r}"
            )
    edits = sorted(
        ((tc_at(t, r, c), text) for t, r, c, text in cells),
        key=lambda e: e[0].start,
        reverse=True,
    )
    for tc, text in edits:
        if tc.children:  # a nested table: never overwrite a whole table
            raise TemplateError("BRSR target cell holds a table")
        xml = (
            xml[: tc.start]
            + _set_cell_text(xml[tc.start : tc.end], text)
            + xml[tc.end :]
        )
    return _rewrite_zip(src, {"word/document.xml": xml.encode("utf-8")})


# --------------------------- plain xlsx (month-wise) ----------------------

# Cell styles of write_xlsx: 0 text, 1 bold, 2 whole number, 3 three
# decimals, 4 header (bold, grey), 5 bold whole number, 6 bold three decimals,
# 7 muted note text.
STYLE_TEXT, STYLE_BOLD, STYLE_INT, STYLE_DEC = 0, 1, 2, 3
STYLE_HEAD, STYLE_BOLD_INT, STYLE_BOLD_DEC, STYLE_NOTE = 4, 5, 6, 7

_STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/>'
    '<numFmt numFmtId="165" formatCode="#,##0.000"/></numFmts>'
    '<fonts count="3"><font><sz val="10"/><name val="Calibri"/></font>'
    '<font><b/><sz val="10"/><name val="Calibri"/></font>'
    '<font><i/><sz val="9"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts>'
    '<fills count="3"><fill><patternFill patternType="none"/></fill>'
    '<fill><patternFill patternType="gray125"/></fill>'
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE7EAEE"/></patternFill></fill></fills>'
    '<borders count="1"><border/></borders>'
    '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
    '<cellXfs count="8"><xf/>'
    '<xf fontId="1" applyFont="1"/>'
    '<xf numFmtId="164" applyNumberFormat="1"/>'
    '<xf numFmtId="165" applyNumberFormat="1"/>'
    '<xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>'
    '<xf numFmtId="164" fontId="1" applyNumberFormat="1" applyFont="1"/>'
    '<xf numFmtId="165" fontId="1" applyNumberFormat="1" applyFont="1"/>'
    '<xf fontId="2" applyFont="1"/>'
    "</cellXfs>"
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/>'
    "</cellStyles></styleSheet>"
)


def _col(n: int) -> str:
    s = ""
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def write_xlsx(
    sheet_name: str,
    rows: list[list[tuple[float | str | None, int]]],
    widths: list[float],
    freeze: tuple[int, int] | None = None,
) -> bytes:
    """A new one-sheet workbook. rows: (value, style) per cell; None is an
    empty cell. freeze: (columns, rows) kept in view while scrolling."""
    body = []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, (value, style) in enumerate(row):
            ref = f"{_col(c)}{r}"
            if value is None:
                cells.append(f'<c r="{ref}" s="{style}"/>')
            elif isinstance(value, (int, float)):
                cells.append(f'<c r="{ref}" s="{style}"><v>{value!r}</v></c>')
            else:
                cells.append(
                    f'<c r="{ref}" s="{style}" t="inlineStr"><is>'
                    f'<t xml:space="preserve">{escape(value)}</t></is></c>'
                )
        body.append(f'<row r="{r}">{"".join(cells)}</row>')
    pane = ""
    if freeze:
        x, y = freeze
        pane = (
            f'<pane xSplit="{x}" ySplit="{y}" topLeftCell="{_col(x)}{y + 1}" '
            'activePane="bottomRight" state="frozen"/>'
        )
    cols = "".join(
        f'<col min="{i}" max="{i}" width="{w}" customWidth="1"/>'
        for i, w in enumerate(widths, start=1)
    )
    sheet = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetViews><sheetView workbookViewId="0">{pane}</sheetView></sheetViews>'
        f"<cols>{cols}</cols><sheetData>{''.join(body)}</sheetData></worksheet>"
    )
    main = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    files = {
        "[Content_Types].xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            "</Types>"
        ),
        "_rels/.rels": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{main}/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>"
        ),
        "xl/workbook.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            f'xmlns:r="{main}"><sheets>'
            f'<sheet name="{escape(sheet_name[:31])}" sheetId="1" r:id="rId1"/>'
            "</sheets></workbook>"
        ),
        "xl/_rels/workbook.xml.rels": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{main}/worksheet" Target="worksheets/sheet1.xml"/>'
            f'<Relationship Id="rId2" Type="{main}/styles" Target="styles.xml"/>'
            "</Relationships>"
        ),
        "xl/worksheets/sheet1.xml": sheet,
        "xl/styles.xml": _STYLES,
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, xml in files.items():
            z.writestr(name, xml.encode("utf-8"))
    return out.getvalue()
