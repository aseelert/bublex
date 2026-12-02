"""
Safe handling of uploaded files (BL-003).

Attachments are user-supplied bytes served from the API origin, so what is shown inline
must be decided from the *content*, never from the stored MIME type or the file name:

- ``inline_decision`` returns the response MIME type and headers for ``GET /api/images/{id}``.
  Only raster images that Pillow confirms (PNG, JPEG, GIF, WebP), PDFs that start with
  ``%PDF-`` and plain text are served inline. Everything else (html, svg, xml, js, unknown)
  is ``Content-Disposition: attachment``.
- Every response carries ``X-Content-Type-Options: nosniff``; inline text and all downloads
  also carry ``Content-Security-Policy: sandbox; default-src 'none'``.
- ``content_disposition`` builds an RFC 6266 header (ASCII fallback plus ``filename*``).
- ``upload_max_bytes`` is the configurable size cap (``UPLOAD_MAX_MB``, default 100).
"""
import os
from io import BytesIO
from typing import Dict, Optional, Tuple
from urllib.parse import quote

DEFAULT_UPLOAD_MAX_MB = 100

# Pillow format name -> MIME type. Only these raster formats may be shown as images.
RASTER_FORMATS: Dict[str, str] = {
    "PNG": "image/png",
    "JPEG": "image/jpeg",
    "GIF": "image/gif",
    "WEBP": "image/webp",
}

SANDBOX_CSP = "sandbox; default-src 'none'"

# Stored MIME types that may be shown inline when their content matches.
_INLINE_TEXT_TYPES = {"text/plain"}


def upload_max_bytes() -> int:
    """Largest accepted upload in bytes: env ``UPLOAD_MAX_MB`` (whole megabytes >= 1), default 100."""
    try:
        return max(1, int(os.getenv("UPLOAD_MAX_MB", ""))) * 1024 * 1024
    except ValueError:
        return DEFAULT_UPLOAD_MAX_MB * 1024 * 1024


def upload_max_mb() -> int:
    return upload_max_bytes() // (1024 * 1024)


def detect_raster_mime(data: bytes) -> Optional[str]:
    """MIME type of a PNG/JPEG/GIF/WebP image whose content Pillow can open, else None."""
    if not data:
        return None
    try:
        from PIL import Image

        with Image.open(BytesIO(data)) as img:
            img.verify()
            return RASTER_FORMATS.get(img.format or "")
    except Exception:  # noqa: BLE001 - anything unreadable is simply "not an image"
        return None


def _looks_like_text(data: bytes) -> bool:
    if b"\x00" in data[:4096]:
        return False
    try:
        data[:65536].decode("utf-8")
        return True
    except UnicodeDecodeError as exc:
        # A multi-byte character cut at the 64 kB boundary is fine.
        return exc.start >= min(len(data), 65536) - 4


def sanitize_filename(name: Optional[str], default: str = "download") -> str:
    """Drop path parts, control characters (CR/LF included), quotes and backslashes."""
    name = (name or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(ch for ch in name if ch >= " " and ch != "\x7f" and ch not in '"\;')
    name = name.strip().strip(".")
    return name[:200] or default


def content_disposition(disposition: str, filename: Optional[str]) -> str:
    """RFC 6266 header value: ``attachment; filename="ascii"; filename*=UTF-8''percent-encoded``."""
    if disposition not in ("inline", "attachment"):
        raise ValueError(disposition)
    clean = sanitize_filename(filename)
    ascii_name = "".join(ch if " " <= ch < "\x7f" and ch != "%" else "_" for ch in clean) or "download"
    value = f'{disposition}; filename="{ascii_name}"'
    if clean != ascii_name:
        value += f"; filename*=UTF-8''{quote(clean, safe='')}"
    return value


_ACTIVE_MIME_MARKERS = ("html", "svg", "javascript", "ecmascript", "xsl")


def attachment_mime(stored_mime: Optional[str]) -> str:
    """MIME type for a download: the stored one, except for types a browser could run (then octet-stream)."""
    stored = (stored_mime or "").split(";")[0].strip().lower()
    if not stored or stored.endswith("xml") or any(marker in stored for marker in _ACTIVE_MIME_MARKERS):
        return "application/octet-stream"
    return stored


def base_headers(is_raster_image: bool) -> Dict[str, str]:
    headers = {"X-Content-Type-Options": "nosniff"}
    if not is_raster_image:
        headers["Content-Security-Policy"] = SANDBOX_CSP
    return headers


def inline_decision(data: bytes, stored_mime: Optional[str], filename: Optional[str]) -> Tuple[str, Dict[str, str]]:
    """(media_type, headers) for the preview endpoint; ``attachment`` unless provably safe to show."""
    raster = detect_raster_mime(data)
    if raster:
        return raster, {**base_headers(True), "Content-Disposition": content_disposition("inline", filename)}

    stored = (stored_mime or "").split(";")[0].strip().lower()
    if stored == "application/pdf" and data[:5] == b"%PDF-":
        # No CSP sandbox here: Chrome's and Firefox's PDF viewers do not run inside a sandboxed frame.
        return "application/pdf", {"X-Content-Type-Options": "nosniff",
                                   "Content-Disposition": content_disposition("inline", filename)}
    if stored in _INLINE_TEXT_TYPES and _looks_like_text(data):
        return "text/plain; charset=utf-8", {**base_headers(False), "Content-Disposition": content_disposition("inline", filename)}

    return attachment_mime(stored_mime), download_headers(filename)


def download_headers(filename: Optional[str]) -> Dict[str, str]:
    return {**base_headers(False), "Content-Disposition": content_disposition("attachment", filename)}
