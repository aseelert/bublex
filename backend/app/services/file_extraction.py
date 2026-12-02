"""
File Text Extraction Service
============================

Extracts plain text from uploaded attachments so the text can be vectorized
and merged into a note's embeddings.

Public API:
    extract_text(data: bytes, mime_type: str, filename: str) -> tuple[str | None, str]
        Returns (text, status). status is one of:
            - 'done'        : extraction succeeded (text is a str, possibly empty)
            - 'unsupported' : the file type is not extractable -> text is None
            - 'error'       : extraction raised an exception -> text is None

Supported types:
    - PDF            (pypdf)
    - DOCX           (python-docx)
    - PPTX           (python-pptx)
    - XLSX           (openpyxl, cell values joined)
    - TXT/CSV/MD/JSON (utf-8 decode, errors='ignore')

Output is capped to ~200k characters to keep embeddings/storage bounded.

Related Files:
    - app/api/images.py : upload-file / vectorize-toggle call extract_text
    - app/api/notes.py  : _upsert_note_embedding appends extracted_text to the
                          note content before chunking
"""
import io
import re
import logging

logger = logging.getLogger(__name__)

# Cap extracted text to keep storage / embedding work bounded (~200k chars).
MAX_EXTRACTED_CHARS = 200_000

# Extensions handled by plain utf-8 decode.
_TEXT_EXTENSIONS = {"txt", "csv", "md", "markdown", "json", "log", "tsv"}

# HTML/HTM — strip tags, yield readable text.
_HTML_EXTENSIONS = {"html", "htm"}

# Map of (mime fragment / extension) -> logical kind for dispatch.
_PDF_EXTS = {"pdf"}
_DOCX_EXTS = {"docx"}
_PPTX_EXTS = {"pptx"}
_XLSX_EXTS = {"xlsx"}
# Subtitle / transcript formats (e.g. Microsoft Teams meeting transcripts
# export as WebVTT .vtt; .srt is the common subtitle variant).
_TRANSCRIPT_EXTS = {"vtt", "srt"}


def _ext(filename: str) -> str:
    """Return the lower-cased file extension (without dot), or ''."""
    if not filename or "." not in filename:
        return ""
    return filename.rsplit(".", 1)[-1].lower().strip()


def _cap(text: str) -> str:
    """Truncate text to the configured maximum length."""
    if text and len(text) > MAX_EXTRACTED_CHARS:
        return text[:MAX_EXTRACTED_CHARS]
    return text


def _extract_pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts = []
    for page in reader.pages:
        page_text = page.extract_text() or ""
        if page_text:
            parts.append(page_text)
    return "\n".join(parts)


def _extract_docx(data: bytes) -> str:
    from docx import Document

    doc = Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs if p.text]
    # Include table cell text as well.
    for table in doc.tables:
        for row in table.rows:
            cells = [cell.text for cell in row.cells if cell.text]
            if cells:
                parts.append("\t".join(cells))
    return "\n".join(parts)


def _extract_pptx(data: bytes) -> str:
    from pptx import Presentation

    prs = Presentation(io.BytesIO(data))
    parts = []
    for slide in prs.slides:
        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    line = "".join(run.text for run in para.runs)
                    if line:
                        parts.append(line)
    return "\n".join(parts)


def _extract_xlsx(data: bytes) -> str:
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    parts = []
    for ws in wb.worksheets:
        for row in ws.iter_rows(values_only=True):
            cells = [str(c) for c in row if c is not None and str(c) != ""]
            if cells:
                parts.append("\t".join(cells))
    wb.close()
    return "\n".join(parts)


def _extract_html(data: bytes) -> str:
    """Strip HTML tags and return readable text for .html/.htm files.

    Uses the stdlib ``html.parser`` to avoid adding new dependencies.
    Preserves newlines from block-level elements (p, div, br, li, …).
    """
    import html as html_module
    from html.parser import HTMLParser

    class _TextExtractor(HTMLParser):
        _BLOCK = {
            "p", "div", "section", "article", "header", "footer",
            "li", "dd", "dt", "h1", "h2", "h3", "h4", "h5", "h6",
            "tr", "td", "th", "br", "hr",
        }
        _SKIP = {"script", "style", "head", "noscript", "template"}

        def __init__(self) -> None:
            super().__init__()
            self._parts: list[str] = []
            self._skip = 0

        def handle_starttag(self, tag: str, _attrs: list) -> None:
            if tag in self._SKIP:
                self._skip += 1
            elif tag in self._BLOCK and self._parts and self._parts[-1] != "\n":
                self._parts.append("\n")

        def handle_endtag(self, tag: str) -> None:
            if tag in self._SKIP:
                self._skip = max(0, self._skip - 1)
            elif tag in self._BLOCK and self._parts and self._parts[-1] != "\n":
                self._parts.append("\n")

        def handle_data(self, data: str) -> None:
            if not self._skip:
                self._parts.append(data)

        def text(self) -> str:
            raw = "".join(self._parts)
            lines = [html_module.unescape(l.strip()) for l in raw.splitlines()]
            # Collapse consecutive blank lines to a single blank.
            out: list[str] = []
            blank = 0
            for line in lines:
                if line == "":
                    blank += 1
                    if blank <= 1:
                        out.append("")
                else:
                    blank = 0
                    out.append(line)
            return "\n".join(out).strip()

    extractor = _TextExtractor()
    extractor.feed(data.decode("utf-8", errors="ignore"))
    return extractor.text()


def _extract_plain_text(data: bytes) -> str:
    return data.decode("utf-8", errors="ignore")


def _extract_transcript(data: bytes) -> str:
    """Turn a WebVTT (.vtt) or SubRip (.srt) transcript into clean dialogue.

    Handles Microsoft Teams meeting transcripts: drops the WEBVTT header,
    cue numbers, NOTE/STYLE/REGION blocks and timestamp lines, converts
    ``<v Speaker Name>spoken text</v>`` voice tags into ``Speaker: text``,
    strips any other markup, and collapses the consecutive duplicate lines
    that live transcripts often produce.
    """
    raw = data.decode("utf-8-sig", errors="ignore")  # utf-8-sig drops a BOM
    out: list[str] = []
    last = None
    for line in raw.splitlines():
        s = line.strip()
        if not s:
            continue
        if s.upper().startswith(("WEBVTT", "NOTE", "STYLE", "REGION")):
            continue
        if "-->" in s:            # timestamp cue line
            continue
        if s.isdigit():           # SRT cue index
            continue
        m = re.match(r"<v\s+([^>]+?)>(.*?)</v>", s, re.IGNORECASE)
        if m:
            speaker = m.group(1).strip()
            text = re.sub(r"<[^>]+>", "", m.group(2)).strip()
            s = f"{speaker}: {text}" if text else ""
        else:
            s = re.sub(r"<[^>]+>", "", s).strip()  # strip any stray tags
        if not s or s == last:    # skip empties / consecutive duplicates
            continue
        last = s
        out.append(s)
    return "\n".join(out)


def extract_text(data: bytes, mime_type: str, filename: str):
    """
    Extract plain text from an uploaded file.

    Args:
        data: Raw file bytes.
        mime_type: MIME type reported by the client (best-effort).
        filename: Original filename (used to infer the extension).

    Returns:
        (text, status) where status is 'done' | 'unsupported' | 'error'.
        On 'unsupported' or 'error', text is None.
    """
    ext = _ext(filename)
    mime = (mime_type or "").lower()

    def _is(exts):
        return ext in exts

    try:
        if _is(_PDF_EXTS) or "pdf" in mime:
            return _cap(_extract_pdf(data)), "done"

        if _is(_DOCX_EXTS) or "wordprocessingml" in mime:
            return _cap(_extract_docx(data)), "done"

        if _is(_PPTX_EXTS) or "presentationml" in mime:
            return _cap(_extract_pptx(data)), "done"

        if _is(_XLSX_EXTS) or "spreadsheetml" in mime:
            return _cap(_extract_xlsx(data)), "done"

        if _is(_TRANSCRIPT_EXTS) or "vtt" in mime or "subrip" in mime:
            return _cap(_extract_transcript(data)), "done"

        if _is(_HTML_EXTENSIONS) or "text/html" in mime:
            return _cap(_extract_html(data)), "done"

        if (
            _is(_TEXT_EXTENSIONS)
            or mime.startswith("text/")
            or mime == "application/json"
            or "csv" in mime
        ):
            return _cap(_extract_plain_text(data)), "done"

        return None, "unsupported"
    except Exception as e:  # noqa: BLE001 - we want to capture any extraction failure
        logger.warning("Text extraction failed for %s (%s): %s", filename, mime_type, e)
        return None, "error"
