"""Test session setup: the update check must never fetch from a real git remote, secrets never go into the real
OS credential store, the vector store is a temporary one, and no test reaches a local Ollama (a closed port:
code that forgets to fake the model fails instead of sending test data to it), while tests run."""
import os
import tempfile

os.environ.setdefault("BUBLEX_UPDATE_CHECK_NETWORK", "off")
os.environ["BUBLEX_SECRET_STORE"] = "file"
os.environ["MILVUS_DATA_PATH"] = tempfile.mkdtemp(prefix="bublex_test_milvus_")
os.environ.setdefault("DATABASE_URL", "sqlite:///" + os.path.join(tempfile.mkdtemp(prefix="bublex_test_db_"), "notes.db"))  # modules imported early never touch database/
os.environ["OLLAMA_BASE_URL"] = "http://127.0.0.1:9"


# TEMPORARY (debug branch only): print every thread's stack when SQLite says "database is locked"
import sys as _sys, threading as _th, traceback as _tb  # noqa: E402
from sqlalchemy import event as _event  # noqa: E402
from sqlalchemy.engine import Engine as _Engine  # noqa: E402

_dumped = [0]


@_event.listens_for(_Engine, "handle_error")
def _lock_dump(ctx):
    if "database is locked" in str(ctx.original_exception) and _dumped[0] < 3:
        _dumped[0] += 1
        names = {t.ident: t.name for t in _th.enumerate()}
        out = [f"=== LOCKDUMP in {_th.current_thread().name}"]
        for ident, frame in _sys._current_frames().items():
            if ident == _th.get_ident():
                continue
            out.append(f"--- thread {names.get(ident)}\n" + "".join(_tb.format_stack(frame)[-12:]))
        _sys.__stderr__.write("\n".join(out) + "\n=== END LOCKDUMP\n")
