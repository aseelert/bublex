"""
Application Configuration
=========================

Central configuration file for all application settings.

Environment Variables (all optional with defaults):
    - BUBLEX_DATA_DIR: folder that holds all data. When it is not set, the folder named in the data-location file is
      used (written by the first-start setup, services/data_location.py, and by scripts/migrate-to-github.sh), else
      the default folder. The three paths below default to folders inside it.
    - BUBLEX_DEFAULT_DATA_DIR / BUBLEX_DATA_LOCATION_FILE: the default folder (<project>/database) and the
      data-location file (<project>/database/data-location). The Homebrew command points both outside the prefix.
    - DATABASE_URL: SQLite database (default: sqlite:///<data dir>/structured/notes.db)
    - MILVUS_DATA_PATH: Milvus Lite data directory (default: <data dir>/unstructured/milvus_data)
    - BACKUP_DIR: backups (default: <data dir>/backups)
    - OLLAMA_BASE_URL: Ollama API URL (default: http://localhost:11434)
    - OLLAMA_MODEL: Default chat model (default: llama3.2)
    - OLLAMA_EMBEDDING_MODEL: Embedding model (default: mxbai-embed-large)
    - OLLAMA_TIMEOUT: API timeout in seconds (default: 300)
    - OLLAMA_NUM_CTX: context window in tokens sent with every generate call (default: 16384).
      Without it Ollama uses its small default and silently cuts long prompts from the start.
    - SEARCH_MIN_SCORE / SEARCH_MIN_SCORE_TEAM: vector similarity cut-offs in [0, 1] (default: 0.4 / 0.25)
    - SEARCH_SCORES_BY_MODEL: JSON, thresholds per embedding model, e.g.
      {"nomic-embed-text": {"min": 0.5, "team": 0.3, "margin": 0.05}}; models not listed use the values above
    - SEARCH_MEANING_MARGIN: Search page, meaning hits must score within this of the best one (default: 0.06)
    - SEARCH_SEMANTIC_ONLY_MIN / SEARCH_MEANING_SPREAD: when no note contains the query words, the best meaning
      hit must reach this similarity (default 0.55) and exceed the median candidate by this much (default 0.05)
    - SEARCH_RRF_K: reciprocal-rank-fusion constant for hybrid search (default: 60)
    - BUBLEX_ALLOWED_HOSTS: extra Host names (comma separated) the API accepts besides localhost,
      127.0.0.1 and [::1]; see app/middleware/request_guard.py (BL-001). "*" = every name, honoured only
      with BUBLEX_LOGIN=required (the container image sets both)
    - BUBLEX_INSTALL: homebrew | docker, set by the package; see app/services/install_method.py and app/container.py
    - BUBLEX_STATE_DIR: one folder instead of ~/.bublex and ~/.config/bublex (login file, backup key, tokens)
    - BUBLEX_UPGRADE_COMMAND: container only, the update command shown in Settings
    - BUBLEX_SKIP_STORAGE_CHECK: container only, 1 = start without the check of the data folder
    - BUBLEX_TLS / BUBLEX_TLS_NAMES / BUBLEX_TLS_CERT / BUBLEX_TLS_KEY: HTTPS in the container, see app/tls.py
    - BUBLEX_TRUSTED_PROXIES: addresses or ranges of proxies whose X-Forwarded-For is believed (services/auth_service.py)
    - BUBLEX_LOG_DIR: folder for app.log / uvicorn.log (default: <project>/logs; the Homebrew install
      points it into the data folder, outside the Homebrew prefix)
    - FRONTEND_PORT / BACKEND_PORT: extra local ports whose origins are accepted (scripts/bublex.sh exports them)
    - UPLOAD_MAX_MB: largest attachment/image upload in MB (default: 100), read per request by services/file_safety.py

Related Files:
    - app/database.py: Uses DATABASE_URL for SQLite connection
    - app/services/milvus_service.py: Uses MILVUS_DATA_PATH and MILVUS_COLLECTION_NAME
    - app/services/ollama_service.py: Uses OLLAMA_* settings
    - app/main.py: Uses API_V1_PREFIX and CORS_ORIGINS

Note:
    AI settings (ollama_base_url, models, prompts) can also be configured
    at runtime via the /api/ai-settings endpoint, stored in SQLite.
"""
import os
from pathlib import Path
from typing import Optional
from app import branding

# Base directory
BASE_DIR = Path(__file__).parent.parent.parent

# Log files (app.log, uvicorn.log). The Homebrew install sets BUBLEX_LOG_DIR so nothing is written into the prefix.
LOGS_DIR = Path(branding.env("LOG_DIR") or (BASE_DIR / "logs"))

DEFAULT_DATA_DIR = Path(os.path.expanduser(branding.env("DEFAULT_DATA_DIR") or str(BASE_DIR / "database")))
DATA_LOCATION_FILE = Path(os.path.expanduser(branding.env("DATA_LOCATION_FILE") or str(BASE_DIR / "database" / "data-location")))


def read_data_location() -> Optional[Path]:
    """The folder named in the data-location file, or None when there is no such file (or it is empty)."""
    try:
        lines = DATA_LOCATION_FILE.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError):
        return None
    name = lines[0].strip() if lines else ""
    return Path(os.path.expanduser(name)) if name else None


def set_data_dir(folder: Path, source: str) -> None:
    """Derive every data path from ``folder``. A path set by its own environment variable stays.

    Runs once at import and again when the first-start setup picks another folder, so other modules must read
    these as ``config.X`` when they need them and never copy them with ``from app.config import X``
    (``test_data_location.py`` fails otherwise)."""
    global DATA_DIR, DATA_DIR_SOURCE, DATABASE_URL, MILVUS_DATA_PATH, BACKUP_DIR
    DATA_DIR = Path(folder)
    DATA_DIR_SOURCE = source  # "environment" | "data_location_file" | "default"
    DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DATA_DIR / 'structured' / 'notes.db'}")
    MILVUS_DATA_PATH = os.getenv("MILVUS_DATA_PATH", str(DATA_DIR / "unstructured" / "milvus_data"))
    BACKUP_DIR = os.getenv("BACKUP_DIR", str(DATA_DIR / "backups"))


# Set when the data-location file names a folder that is not there (a drive that is not connected). Bublex then runs on
# the default folder but answers only the setup routes, so nobody writes notes into the wrong database.
DATA_LOCATION_MISSING: Optional[Path] = None

if branding.env("DATA_DIR"):
    set_data_dir(Path(os.path.expanduser(branding.env("DATA_DIR"))), "environment")
else:
    _chosen = read_data_location()
    if _chosen is not None and _chosen.is_dir():
        set_data_dir(_chosen, "data_location_file")
    else:
        DATA_LOCATION_MISSING = _chosen
        set_data_dir(DEFAULT_DATA_DIR, "default")

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "sqlite:///:memory:")

# Milvus Configuration (MILVUS_DATA_PATH: see set_data_dir)
# Versioned: v1 ("notes_embeddings") used the L2 metric; v2 uses inner product on normalized vectors
# (cosine). A metric cannot change in place, so the old collection is kept as the legacy source.
MILVUS_LEGACY_COLLECTION_NAME = "notes_embeddings"
MILVUS_COLLECTION_NAME = "notes_embeddings_v2"
MILVUS_EMBEDDING_DIMENSION = 1024  # Default for mxbai-embed-large

# Search scoring. Vector scores are cosine similarity clamped to [0, 1] (higher = better).
# For unit vectors squared-L2 = 2 - 2*cos, so the old hand-tuned L2 cut-offs 1.2 / 1.5 correspond
# to scores 0.4 / 0.25, which are the defaults here.
#
# Vectors are L2-normalised before insert and before every query (milvus_service.normalize_vector), so
# the inner-product metric is a true cosine whatever the embedding endpoint returns, and the scores
# these cut-offs are compared with are always in [0, 1]. Tune per embedding model via the environment.
def _env_score(name: str, default: float) -> float:
    """Read a [0, 1] threshold from the environment; invalid or out-of-range values fall back to the default."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw)
    except ValueError:
        value = float("nan")
    if not 0.0 <= value <= 1.0:  # also rejects NaN
        import logging

        logging.getLogger(__name__).warning("Ignoring %s=%r (expected a number between 0 and 1); using %s", name, raw, default)
        return default
    return value


SEARCH_MIN_SCORE = _env_score("SEARCH_MIN_SCORE", 0.4)
SEARCH_MIN_SCORE_TEAM = _env_score("SEARCH_MIN_SCORE_TEAM", 0.25)  # lenient cut-off for "who / team" questions
SEARCH_MEANING_MARGIN = _env_score("SEARCH_MEANING_MARGIN", 0.06)  # Search page: distance from the best meaning hit
def _scores_by_model() -> dict:
    """Parse SEARCH_SCORES_BY_MODEL; anything invalid is ignored (the global defaults stay in force)."""
    raw = os.getenv("SEARCH_SCORES_BY_MODEL")
    if not raw or not raw.strip():
        return {}
    import json
    import logging

    try:
        data = json.loads(raw)
        table = {}
        for model, values in data.items():
            row = {}
            for key in ("min", "team", "margin"):
                if key in values and 0.0 <= float(values[key]) <= 1.0:
                    row[key] = float(values[key])
            table[_model_key(model)] = row
        return table
    except Exception as exc:  # noqa: BLE001 - bad JSON must not stop the app
        logging.getLogger(__name__).warning("Ignoring SEARCH_SCORES_BY_MODEL (%s); using the global thresholds", exc)
        return {}


def _model_key(name: str) -> str:
    """Model name without registry prefix noise: 'nomic-embed-text:latest' and 'nomic-embed-text' are the same."""
    name = (name or "").strip().lower()
    return name[: -len(":latest")] if name.endswith(":latest") else name


def score_thresholds(model_name: str = "") -> dict:
    """Relevance cut-offs for one embedding model: {"min", "team", "margin"}.

    Cosine scores differ between embedding models, so a cut-off tuned for one model is wrong for
    another. Models without an entry in SEARCH_SCORES_BY_MODEL get the global values
    (SEARCH_MIN_SCORE, SEARCH_MIN_SCORE_TEAM, SEARCH_MEANING_MARGIN), which are the safe default.
    """
    table = _scores_by_model()
    # an outside embeddings model is labelled "<model> via <host>" (#98): its cut-offs are set under the bare model name
    row = table.get(_model_key(model_name)) or table.get(_model_key((model_name or "").split(" via ", 1)[0]), {})
    return {
        "min": row.get("min", SEARCH_MIN_SCORE),
        "team": row.get("team", SEARCH_MIN_SCORE_TEAM),
        "margin": row.get("margin", SEARCH_MEANING_MARGIN),
    }


# Semantic-only answers (no note contains the words): the best similarity must reach this floor AND stand out
# from the other candidates by SEARCH_MEANING_SPREAD (best minus median of the candidate scores), so
# gibberish, whose scores are flat, finds nothing. Both are per embedding model: tune via the environment.
SEARCH_SEMANTIC_ONLY_MIN = _env_score("SEARCH_SEMANTIC_ONLY_MIN", 0.55)
SEARCH_MEANING_SPREAD = _env_score("SEARCH_MEANING_SPREAD", 0.05)
SEARCH_RRF_K = int(os.getenv("SEARCH_RRF_K", "60"))  # reciprocal-rank-fusion constant for hybrid search

# Ollama Configuration
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")
OLLAMA_EMBEDDING_MODEL = os.getenv("OLLAMA_EMBEDDING_MODEL", "mxbai-embed-large")
OLLAMA_TIMEOUT = int(os.getenv("OLLAMA_TIMEOUT", "300"))  # 5 minutes
OLLAMA_NUM_CTX = int(os.getenv("OLLAMA_NUM_CTX", "16384"))  # tokens; Ollama's own default is far smaller
OLLAMA_USE_MPS = os.getenv("OLLAMA_USE_MPS", "true").lower() == "true"

# API Configuration
API_V1_PREFIX = "/api"
CORS_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
]

# Backup Configuration
BACKUP_RETENTION_DAYS = int(os.getenv("BACKUP_RETENTION_DAYS", "7"))
BACKUP_TIME = os.getenv("BACKUP_TIME", "02:00")  # Default: 2 AM
# Account export/import (#113): largest .bublex-account file the import endpoints accept, in MB (413 above it)
ACCOUNT_IMPORT_MAX_MB = int(os.getenv("ACCOUNT_IMPORT_MAX_MB", "200"))
# Largest backup file accepted by the first-start "Restore an existing database" upload.
RESTORE_UPLOAD_MAX_MB = int(os.getenv("RESTORE_UPLOAD_MAX_MB", "4096"))
# Passphrase file for encrypted backups (mode 0600). Keep it OUTSIDE the backup directory: that folder
# may be synced to cloud storage. BUBLEX_BACKUP_PASSPHRASE (environment) takes precedence over the file.
BACKUP_KEY_FILE = os.getenv("BACKUP_KEY_FILE") or str(branding.data_path("backup.key"))
# Auto-archive of old completed activities runs on the same scheduler, after the nightly backup
AUTO_ARCHIVE_TIME = os.getenv("AUTO_ARCHIVE_TIME", "03:30")  # Default: 3:30 AM
