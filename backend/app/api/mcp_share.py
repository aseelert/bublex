"""MCP tools for share files (``app/api/share.py``): groups, accounts, people and customer contacts for a colleague."""
import base64
import binascii
import os
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app import config
from app.services import account_export_transport as files
from app.services import share_transport as transport

MAX_BASE64_BYTES = 2 * 1024 * 1024
_OPTION_KEYS = ("decisions", "links", "fill_empty", "content")


def _export_share(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Write the file into the account-exports folder; the result has counts and the path, never the content."""
    try:
        req = transport.parse_request(args)
        share, data, filename = transport.build_export(db, req)
        path = files.unique_path(files.export_folder(db), filename)
        files.write_private(path, data)
    except OSError as exc:
        raise ValueError(f"Could not write the export file: {exc.strerror or 'file error'}") from None
    return {
        "filename": os.path.basename(path), "path": path, "size_bytes": len(data), "encrypted": bool(req.passphrase), "full": share["full"],
        "counts": {kind: len(share[kind]) for kind in transport.service.KINDS}, "warnings": [*transport.summary(db, req)["warnings"], *share["export_warnings"]],
    }


def _load(db: Session, args: Dict[str, Any]):
    file_path, payload = args.get("file_path"), args.get("content_base64")
    if bool(file_path) == bool(payload):
        raise ValueError("Give exactly one of file_path (a file in the account-exports folder) or content_base64")
    if file_path:
        real = files.resolve_export_file(files.export_folder(db), str(file_path))
        if os.path.getsize(real) > config.ACCOUNT_IMPORT_MAX_MB * 1024 * 1024:
            raise ValueError(f"The file is larger than {config.ACCOUNT_IMPORT_MAX_MB} MB")
        with open(real, "rb") as handle:
            data = handle.read()
    else:
        if len(str(payload)) > MAX_BASE64_BYTES * 4 // 3 + 8:
            raise ValueError("content_base64 is too large (about 2 MB): copy the file into the account-exports folder and use file_path")
        try:
            data = base64.b64decode(str(payload), validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("content_base64 is not valid base64") from None
    share = transport.decode(data, args.get("passphrase") or None)
    return share, transport.parse_options({k: args[k] for k in _OPTION_KEYS if k in args})


def _preview_share_import(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return transport.preview(db, *_load(db, args))


def _import_share(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return transport.run_import(db, *_load(db, args))


SHARE_HANDLERS = {
    "bublex_export_share": _export_share,
    "bublex_preview_share_import": _preview_share_import,
    "bublex_import_share": _import_share,
}

def _schema(properties: Dict[str, Any]) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": [], "additionalProperties": False}


_IDS = {"description": "'all' or a list of ids"}
_IMPORT = {
    "file_path": {"type": "string", "description": "File in the account-exports folder"},
    "content_base64": {"type": "string"},
    "passphrase": {"type": "string"},
    "decisions": {"type": "object", "description": "ref -> {action: use|create|skip, id}"},
    "links": {"type": "object", "description": "person/contact ref -> accounts, account ref -> groups; each a ref or an existing id"},
    "fill_empty": {"type": "boolean", "default": True},
    "content": {"type": "boolean", "default": True},
}
SHARE_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_export_share",
        "description": "Write groups (clusters), accounts, people and customer contacts to a .bublex-share file for a colleague, without notes. full=true adds everything of the accounts (needs the account export switch). Returns path and counts.",
        "inputSchema": _schema({
            "groups": _IDS, "accounts": _IDS, "people": _IDS, "customers": _IDS,
            "include_linked": {"type": "boolean", "default": True, "description": "Also what belongs to the chosen records"},
            "include_archived": {"type": "boolean"},
            "include_personal": {"type": "boolean", "default": False},
            "full": {"type": "boolean", "default": False},
            "include_sensitive": {"type": "boolean", "default": False, "description": "Needs passphrase"},
            "include_attachments": {"type": "boolean", "default": True},
            "max_attachment_mb": {"type": "integer", "default": 25},
            "passphrase": {"type": "string", "description": "8+ characters; encrypts the file"},
        }),
    },
    {
        "name": "bublex_preview_share_import",
        "description": "Dry run of a .bublex-share import: each record (ref) with the proposed action, existing candidates and links. Writes nothing. Run before bublex_import_share.",
        "inputSchema": _schema(_IMPORT),
    },
    {
        "name": "bublex_import_share",
        "description": "Import a .bublex-share file. Existing records are used, not duplicated or overwritten; decisions and links change the proposal of the preview.",
        "inputSchema": _schema(_IMPORT),
    },
]
