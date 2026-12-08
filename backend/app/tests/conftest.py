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
