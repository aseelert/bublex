"""scripts/release/finish_release.py: the release workflow relies on it to check versions, write notes and move the formula."""
import importlib.util
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _load(tmp_path):
    for rel in ("backend/app/version.py", "frontend/package.json", "docs/changelog.md", "Formula/bublex.rb"):
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / rel, tmp_path / rel)
    spec = importlib.util.spec_from_file_location("finish_release", ROOT / "scripts/release/finish_release.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.ROOT = tmp_path
    return mod


def test_current_version_is_a_prepared_release(tmp_path):
    mod = _load(tmp_path)
    from app.version import BACKEND_VERSION
    mod.check(BACKEND_VERSION)  # exits on a mismatch
    assert mod.section(BACKEND_VERSION)  # the running version has its changelog section


def test_check_fails_on_mismatch_and_formula_moves(tmp_path, capsys):
    mod = _load(tmp_path)
    try:
        mod.check("99.0.0")
        raise AssertionError("a version without changelog section must fail")
    except SystemExit as exc:
        assert exc.code == 1
    sha = "b" * 40
    mod.formula("v99.0.0", sha)
    text = (tmp_path / "Formula/bublex.rb").read_text()
    assert 'tag:      "v99.0.0"' in text and f'revision: "{sha}"' in text
    out = tmp_path / "notes.md"
    from app.version import BACKEND_VERSION
    mod.notes(BACKEND_VERSION, str(out))
    assert "brew upgrade bublex" in out.read_text()
