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
# Sponsorship: tests never read the real token file and never call a token page. The whole suite shares one database
# and creates far more notes than the free limit, so it runs as a sponsor: with a key pair made here for this run
# (the real private key is not in the repository) and a token signed with it. test_sponsor.py takes that away again
# and tests the free plan.
os.environ["BUBLEX_SPONSOR_FILE"] = os.path.join(tempfile.mkdtemp(prefix="bublex_test_sponsor_"), "sponsor.json")
for _name in ("BUBLEX_SPONSOR_URL", "SYNAPTIK_SPONSOR_TOKEN", "SYNAPTIK_SPONSOR_URL"):
    os.environ.pop(_name, None)


def _sponsor_the_test_run():
    import importlib.util
    import sys

    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    backend = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if backend not in sys.path:
        sys.path.insert(0, backend)
    from app import sponsor

    spec = importlib.util.spec_from_file_location("sign_token", os.path.join(backend, "..", "scripts", "sponsor", "sign_token.py"))
    sign_token = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sign_token)
    key = Ed25519PrivateKey.generate()
    sponsor.DEFAULT_SPONSOR_URL = ""  # no test ever calls the real token page; tests that need one set BUBLEX_SPONSOR_URL
    sponsor.PUBLIC_KEYS["test-suite"] = sign_token.public_key_text(key)
    os.environ["BUBLEX_SPONSOR_TOKEN"] = sign_token.sign(key, "test-suite", "test-suite", "lifetime")


_sponsor_the_test_run()
