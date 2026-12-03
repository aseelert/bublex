"""Checks the Homebrew formula template and wrapper (issue #136). No brew needed."""
import shutil
import subprocess
import re
from pathlib import Path

import pytest

PKG = Path(__file__).resolve().parents[3] / "packaging" / "homebrew"
FORMULA = Path(__file__).resolve().parents[3] / "Formula" / "bublex.rb"  # the repository is its own tap
WRAPPER = PKG / "bublex-wrapper.sh"


def test_formula_references_required_pieces():
    text = FORMULA.read_text()
    assert "class Bublex < Formula" in text
    assert 'depends_on "python@3.11"' in text
    assert 'depends_on "node"' in text and 'depends_on "sqlite"' in text and "ollama" in text
    assert 'depends_on "git"' not in text  # `brew audit` rejects it: git is always there for Homebrew itself
    assert "backend/requirements.txt" in (PKG / "post-install.sh").read_text()  # the pinned requirements
    assert "BUBLEX_INSTALL" in text and '"homebrew"' in text
    assert "APP_GIT_COMMIT" in text and "APP_GIT_BRANCH" in text
    assert "service do" in text and "def caveats" in text
    assert "backup-before-upgrade" in text and "bublex upgrade" in text


def test_data_dir_is_outside_prefix():
    formula = FORMULA.read_text()
    wrapper = WRAPPER.read_text()
    assert "Application Support/Bublex" in formula
    assert "Application Support/Bublex" in wrapper
    assert "BUBLEX_DATA_DIR" in wrapper
    for name in ("DATABASE_URL", "MILVUS_DATA_PATH", "BACKUP_DIR"):
        assert name in wrapper
    # data folder must not be derived from the prefix
    assert "libexec" not in wrapper and "HOMEBREW_PREFIX" not in wrapper


def test_wrapper_backs_up_sqlite_and_milvus():
    text = WRAPPER.read_text()
    assert ".backup" in text and "integrity_check" in text
    assert "milvus" in text.lower() and "pre-update" in text
    # upgrade must back up first and abort when the backup fails
    upgrade = text[text.index("upgrade)"):]
    assert upgrade.index("backup_before_upgrade") < upgrade.index("brew upgrade")
    assert "|| exit 1" in upgrade


@pytest.mark.skipif(shutil.which("ruby") is None, reason="ruby not installed")
def test_formula_ruby_syntax():
    result = subprocess.run(["ruby", "-c", str(FORMULA)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.skipif(shutil.which("bash") is None, reason="bash not installed")
def test_wrapper_bash_syntax():
    result = subprocess.run(["bash", "-n", str(WRAPPER)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


@pytest.mark.skipif(shutil.which("sqlite3") is None, reason="sqlite3 not installed")
def test_wrapper_backup_runs_in_temp_dir(tmp_path):
    data = tmp_path / "data"
    (data / "structured").mkdir(parents=True)
    (data / "unstructured" / "milvus_data").mkdir(parents=True)
    (data / "unstructured" / "milvus_data" / "f").write_text("x")
    subprocess.run(["sqlite3", str(data / "structured" / "notes.db"), "create table t(a);"], check=True)
    env = {"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path),
           "BUBLEX_DATA_DIR": str(data), "APP_GIT_COMMIT": "abc", "BACKEND_PORT": "1"}
    result = subprocess.run(["bash", str(WRAPPER), "backup-before-upgrade"],
                            capture_output=True, text=True, env=env)
    assert result.returncode == 0, result.stderr
    folders = list((data / "backups" / "pre-update").iterdir())
    assert len(folders) == 1
    assert (folders[0] / "notes.db").exists()
    assert (folders[0] / "milvus_data" / "f").exists()
    assert str(folders[0]) in result.stdout


def test_formula_uses_the_public_github_host():
    """Tap and source come from github.com/aseelert/bublex, with a git url (tag + revision), not a tarball."""
    path = FORMULA
    code = [line.split("#", 1)[0] for line in path.read_text(encoding="utf-8").splitlines()]
    text = "\n".join(code)
    assert "https://github.com/aseelert/bublex.git" in text
    assert "example.invalid" not in text and "sha256" not in text  # a git url needs tag + revision, no tarball hash
    assert 'tag:' in text and 'revision:' in text


# ---------------------------------------------------------------- the real install (#114): what it taught us

POST_INSTALL = PKG / "post-install.sh"
LOCAL_TEST = PKG / "local-test.sh"
REPO = Path(__file__).resolve().parents[3]
BACKEND = REPO / "backend"


def test_committed_formula_is_the_unmodified_remote_formula():
    """The formula in the repository points at github.com/aseelert/bublex. The local test copy is made by local-test.sh."""
    text = "\n".join(line.split("#", 1)[0] for line in FORMULA.read_text().splitlines())
    assert "file://" not in text and "using:    :git" in text  # ssh addresses are not detected as git by themselves
    # tag and full revision of a release (set in a follow-up commit after tagging)
    assert re.search(r'tag:\s+"v\d+\.\d+\.\d+"', text), "formula tag must be a release tag vX.Y.Z"
    assert re.search(r'revision:\s+"[0-9a-f]{40}"', text), "formula revision must be a full commit hash"
    assert "0" * 40 not in text
    # the local test helper replaces only the url, never the committed file
    helper = LOCAL_TEST.read_text()
    assert "using:    :git" in helper and "file://" in helper
    assert "The formula in the repository is not changed" in helper


def test_virtualenv_and_frontend_are_built_after_install_not_during():
    """Homebrew rewrites install names of every library in the keg right after `install`; that fails for pip
    wheel libraries (PIL/.dylibs/libpng16.16.dylib: "load commands do not fit in the header") and makes
    `brew install` exit 1. So pip and npm run in post_install_steps."""
    formula = FORMULA.read_text()
    install = formula[formula.index("def install"):formula.index("post_install_steps do")]
    code = "\n".join(line.split("#", 1)[0] for line in install.splitlines())
    assert "pip" not in code and "npm" not in code and "venv" not in code
    assert "post_install_steps do" in formula and "network_access: true" in formula
    assert "packaging/homebrew/post-install.sh" in formula
    script = POST_INSTALL.read_text()
    assert "-m venv" in script and "install -r" in script and "backend/requirements.txt" in script
    assert "npm ci" in script and "npm run build" in script
    assert ".requirements.sha256" in script  # scripts/bublex.sh compares this stamp, so nothing is installed at start
    assert "APP_GIT_COMMIT" in script


def test_formula_pins_python_311_and_uses_opt_paths():
    formula = FORMULA.read_text()
    assert "opt/python@3.11/bin/python3.11" in formula and "opt/node/bin" in formula
    # milvus-lite 3.x cannot open existing data files: the pin the virtualenv installs from must stay
    requirements = (BACKEND / "requirements.txt").read_text()
    assert "milvus-lite>=2.4.0,<3.0.0" in requirements


@pytest.mark.skipif(shutil.which("bash") is None, reason="bash not installed")
def test_other_scripts_bash_syntax():
    for script in (POST_INSTALL, LOCAL_TEST, REPO / "scripts" / "bublex.sh"):
        result = subprocess.run(["bash", "-n", str(script)], capture_output=True, text=True)
        assert result.returncode == 0, f"{script.name}: {result.stderr}"


def test_wrapper_keeps_everything_outside_the_prefix():
    text = WRAPPER.read_text()
    for name in ("BUBLEX_RUN_DIR", "BUBLEX_LOG_DIR", "BUBLEX_RELOAD"):
        assert name in text
    assert "foreground)" in text and "trap" in text  # what `brew services` runs
    assert "--noproxy" in text  # corporate proxies must not catch the local health probe


@pytest.mark.skipif(shutil.which("bash") is None or shutil.which("sqlite3") is None, reason="bash/sqlite3 not installed")
def test_backup_is_refused_while_the_backend_runs_and_leaves_no_folder(tmp_path):
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 - stdlib name
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"{}")

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        data = tmp_path / "data"
        (data / "structured").mkdir(parents=True)
        (data / "unstructured" / "milvus_data").mkdir(parents=True)
        subprocess.run(["sqlite3", str(data / "structured" / "notes.db"), "create table t(a);"], check=True)
        env = {"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path),
               "BUBLEX_DATA_DIR": str(data), "APP_GIT_COMMIT": "abc", "BACKEND_PORT": str(server.server_port)}
        result = subprocess.run(["bash", str(WRAPPER), "backup-before-upgrade"], capture_output=True, text=True, env=env)
    finally:
        server.shutdown()
    assert result.returncode == 1
    assert "bublex stop" in result.stderr
    assert not (data / "backups" / "pre-update").exists()  # a refused backup must not leave a half-filled folder


def _run_python(code: str, env_extra: dict, tmp_path):
    import os
    import sys

    env = {**os.environ, "DATABASE_URL": f"sqlite:///{tmp_path}/n.db", **env_extra}
    return subprocess.run([sys.executable, "-c", code], cwd=str(BACKEND), capture_output=True, text=True, env=env)


def test_log_folder_can_be_moved_out_of_the_prefix(tmp_path):
    logs = tmp_path / "data" / "logs"
    result = _run_python("import app.logging_config as l; print(l.LOGS_DIR)", {"BUBLEX_LOG_DIR": str(logs)}, tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip().endswith(str(logs))
    assert logs.is_dir()  # created, including parents


def test_default_log_folder_is_unchanged(tmp_path):
    result = _run_python("import app.config as c; print(c.LOGS_DIR)", {"BUBLEX_LOG_DIR": ""}, tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == str(REPO / "logs")


def test_update_check_shows_brew_commands_for_a_brew_install(tmp_path):
    code = ("from app.services import update_check as u; "
            "print(u.update_commands()); print(' | '.join(u.update_steps()))")
    brew = _run_python(code, {"BUBLEX_INSTALL": "homebrew"}, tmp_path)
    assert brew.returncode == 0, brew.stderr
    assert "bublex upgrade" in brew.stdout and "git pull" not in brew.stdout
    plain = _run_python(code, {"BUBLEX_INSTALL": ""}, tmp_path)
    assert plain.returncode == 0, plain.stderr
    assert "git pull" in plain.stdout


@pytest.mark.skipif(shutil.which("bash") is None, reason="bash not installed")
def test_launcher_never_installs_anything_in_a_brew_install(tmp_path):
    """BUBLEX_INSTALL=homebrew: setup only verifies and points to `brew reinstall`, it never creates a venv."""
    import os

    env = {**os.environ, "BUBLEX_INSTALL": "homebrew", "BUBLEX_RUN_DIR": str(tmp_path / "run"),
           "BUBLEX_VENV_PY": str(tmp_path / "missing" / "python")}
    result = subprocess.run(["bash", str(REPO / "scripts" / "bublex.sh"), "setup"], capture_output=True, text=True, env=env)
    assert result.returncode != 0
    assert "brew reinstall bublex" in result.stderr
    assert not (tmp_path / "missing").exists()


def test_formula_keeps_the_old_command():
    new = FORMULA.read_text()
    assert 'install_symlink "bublex" => "synaptik"' in new  # `synaptik` stays an alias command
    assert 'conflicts_with "synaptik"' in new
    assert not (PKG / "synaptik.rb").exists() and not (PKG / "synaptik-wrapper.sh").exists()


def test_wrapper_reads_the_old_variables_and_data_folder():
    text = WRAPPER.read_text()
    assert "SYNAPTIK_" in text and "Application Support/Synaptik" in text


def test_wrapper_data_dir_fallbacks_use_a_temp_home(tmp_path):
    base = {"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path)}

    def data_dir(extra):
        result = subprocess.run(["bash", str(WRAPPER), "data-dir"], capture_output=True, text=True, env={**base, **extra})
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    assert data_dir({"SYNAPTIK_DATA_DIR": str(tmp_path / "old-var")}) == str(tmp_path / "old-var")  # old variable
    assert data_dir({"SYNAPTIK_DATA_DIR": "/a", "BUBLEX_DATA_DIR": "/b"}) == "/b"  # the new one wins
    fresh = data_dir({})
    assert fresh.endswith(("Application Support/Bublex", ".local/share/bublex"))
    legacy = Path(fresh.replace("Bublex", "Synaptik").replace("/bublex", "/synaptik"))
    legacy.mkdir(parents=True)
    assert data_dir({"BUBLEX_MIGRATE_DIRS": "0"}) == str(legacy)  # switched off: the Synaptik folder stays in use
    assert data_dir({}) == fresh and legacy.is_symlink()  # default: moved, symlink left behind
