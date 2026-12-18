"""
Document folders as a personal source (read-only, local only)
=============================================================

Folders of ordinary files (PDF, Word, PowerPoint, Excel, Markdown, text), as they lie in Box, OneDrive or
any folder on this computer. No wiki structure is needed. Configuration:

    "documents": {"folders": [
        {"path": "~/Box/Customers"},                         # each subfolder is an account: .../Acme Motors/...
        {"path": "~/Box/Acme deal room", "account": "Acme Motors"}   # everything in it belongs to one account
    ]}

The sync builds an index (``personal_sources_documents.json`` next to the settings): per file its account,
title, date and the extracted text (capped). Only new or changed files are read again. The text stays on this
computer and is only used for the account overview, questions and playbooks with the local model; it is never
copied into notes.

Files that are only in the cloud (Box, OneDrive "online-only" placeholders) are skipped, not downloaded: reading
them would start a download of the whole folder. Make them available offline to include them.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

EXTENSIONS = {".pdf", ".docx", ".pptx", ".xlsx", ".md", ".markdown", ".txt"}
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_TEXT_CHARS = 30_000
MAX_FILES = 5000


def is_cloud_placeholder(path: Path, st: os.stat_result) -> bool:
    """True for a file whose content is not on this computer (it would be downloaded when read)."""
    attrs = getattr(st, "st_file_attributes", 0)  # Windows: OFFLINE or RECALL_ON_DATA_ACCESS
    if attrs & (0x1000 | 0x400000):
        return True
    if getattr(st, "st_flags", 0) & 0x40000000:  # macOS SF_DATALESS
        return True
    blocks = getattr(st, "st_blocks", None)
    return blocks is not None and st.st_size > 0 and blocks == 0


def _files(root: Path):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for name in sorted(filenames):
            if name.startswith((".", "~$")) or Path(name).suffix.lower() not in EXTENSIONS:
                continue
            yield Path(dirpath) / name


def _title(path: Path) -> str:
    return re.sub(r"[_]+", " ", path.stem).strip()


def _extract(path: Path) -> Optional[str]:
    from app.services.file_extraction import extract_text

    text, status = extract_text(path.read_bytes(), "", path.name)
    if status != "done" or text is None:
        return None
    return re.sub(r"[ \t]+", " ", text).strip()  # the whole text is embedded; the index keeps MAX_TEXT_CHARS


class DocumentIndex:
    def __init__(self, path: Path):
        self.path = path

    def load(self) -> Dict[str, Any]:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"updated_at": None, "files": {}}

    def save(self, data: Dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        if os.name == "posix":
            os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    def for_account(self, account_id: int) -> List[Dict[str, Any]]:
        files = [dict(f, path=p) for p, f in self.load().get("files", {}).items() if f.get("account_id") == account_id]
        return sorted(files, key=lambda f: f.get("modified") or "", reverse=True)


def _embedded(vectors, value) -> bool:
    """Was the file embedded by the model ``vectors`` uses now? (an older DocumentVectors double: any true value)"""
    check = getattr(vectors, "is_embedded", None)
    return check(value) if callable(check) else bool(value)


def update_index(folders: List[Dict[str, Any]], account_of: Callable[[str], Optional[Any]], index: DocumentIndex,
                 extract: Callable[[Path], Optional[str]] = _extract, dry_run: bool = False, vectors=None) -> Dict[str, Any]:
    """Scan the folders; read new or changed files. ``account_of(name)`` returns the Bublex account or None.
    With ``vectors`` (a DocumentVectors) every new or changed file is also embedded; a file whose embedding failed
    (Ollama not running) is tried again on the next run, and passages of files that are gone are deleted."""
    old = index.load().get("files", {})
    files: Dict[str, Any] = {}
    report = {"files": 0, "read": 0, "unchanged": 0, "cloud_only": 0, "too_large": 0, "unreadable": 0,
              "no_account": [], "missing_folders": [], "embedded": 0, "passages": 0, "embed_errors": 0}

    def embed(key: str, entry: Dict[str, Any], text: str) -> None:
        if vectors is None or dry_run:
            return
        try:
            report["passages"] += vectors.replace(key, entry["account_id"], entry["title"], entry["modified"], text)
            entry["embedded"] = getattr(vectors, "embedded_marker", True)  # the model label for an outside model (#98)
            report["embedded"] += 1
        except Exception as exc:  # Ollama or the vector store not available: keep the file, embed next time
            entry["embedded"] = False
            report["embed_errors"] += 1
            report.setdefault("embed_error", f"{type(exc).__name__}: {str(exc)[:160]}")
    for folder in folders:
        root = Path(str(folder.get("path") or "")).expanduser()
        if not root.is_dir():
            report["missing_folders"].append(str(folder.get("path")))
            continue
        fixed = account_of(folder["account"]) if folder.get("account") else None
        for f in _files(root):
            if len(files) >= MAX_FILES:
                break
            rel = f.relative_to(root)
            acc = fixed or (account_of(rel.parts[0]) if len(rel.parts) > 1 else None)
            if acc is None:
                name = folder.get("account") or (rel.parts[0] if len(rel.parts) > 1 else root.name)
                if name not in report["no_account"]:
                    report["no_account"].append(name)
                continue
            try:
                st = f.stat()
            except OSError:
                report["unreadable"] += 1
                continue
            if is_cloud_placeholder(f, st):
                report["cloud_only"] += 1
                continue
            if st.st_size > MAX_FILE_BYTES:
                report["too_large"] += 1
                continue
            key, stamp = str(f), f"{st.st_mtime_ns}:{st.st_size}"
            report["files"] += 1
            prev = old.get(key)
            if prev and prev.get("stamp") == stamp and prev.get("account_id") == acc.id:
                files[key] = prev
                report["unchanged"] += 1
                if vectors is not None and not _embedded(vectors, prev.get("embedded")):
                    text = _safe(extract, f) if not dry_run else None
                    if text:
                        embed(key, prev, text)
                continue
            text = None if dry_run else _safe(extract, f)
            if text is None and not dry_run:
                report["unreadable"] += 1
                continue
            report["read"] += 1
            entry = {"stamp": stamp, "account_id": acc.id, "title": _title(f), "folder": str(rel.parent),
                     "modified": datetime.fromtimestamp(st.st_mtime, timezone.utc).date().isoformat(), "text": (text or "")[:MAX_TEXT_CHARS]}
            files[key] = entry
            if text:
                embed(key, entry, text)
    if not dry_run:
        if vectors is not None:
            try:
                report["removed"] = vectors.keep_only(list(files))
            except Exception as exc:
                report.setdefault("embed_error", f"{type(exc).__name__}: {str(exc)[:160]}")
        index.save({"updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "files": files})
    return report


def _safe(extract: Callable[[Path], Optional[str]], f: Path) -> Optional[str]:
    try:
        return extract(f)
    except Exception:  # one broken file must not stop the scan
        return None


def best_passages(docs: List[Dict[str, Any]], query_words: List[str], limit: int = 4, chars: int = 1200) -> List[Dict[str, str]]:
    """The documents that match the words best, each with the passage around the most matches."""
    from app.services.personal_sources import fold

    scored = []
    for d in docs:
        folded = " ".join(fold(f"{d['title']} {d.get('text', '')}"))
        s = sum(folded.count(w) for w in query_words)
        if s:
            scored.append((s, d))
    out = []
    for _, d in sorted(scored, key=lambda x: -x[0])[:limit]:
        text = d.get("text", "")
        low = text.lower()
        hits = [low.find(w) for w in query_words if low.find(w) >= 0]
        start = max(0, min(hits) - chars // 4) if hits else 0
        out.append({"title": d["title"], "modified": d.get("modified"), "path": d["path"],
                    "text": re.sub(r"\s+", " ", text[start:start + chars]).strip()})
    return out
