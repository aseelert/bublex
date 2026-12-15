"""MkDocs hook: the version label in the sidebar of the docs ("Version 2.3.0") comes from frontend/package.json, so a
release (which sets that version) updates the docs without a second edit. Used when mkdocs.yml has extra.version: auto."""
import json
import pathlib


def on_config(config):
    if config.extra.get("version") == "auto":
        package = pathlib.Path(config.config_file_path).parent / "frontend" / "package.json"
        config.extra["version"] = "Version " + json.loads(package.read_text())["version"]
    return config
