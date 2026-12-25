"""
Database Configuration and Session Management
==============================================

Manages SQLite database connection, session factory, and schema migrations.

Components:
    - engine: SQLAlchemy engine for SQLite connection
    - SessionLocal: Session factory for database operations
    - Base: Declarative base class for all ORM models
    - get_db(): FastAPI dependency for getting database sessions
    - init_db(): Initializes database and runs migrations

Migrations (auto-applied on startup):
    - _ensure_account_salesforce_column(): Adds salesforce_opportunities columns
    - _ensure_user_preference_columns(): Adds only_accounts_with_notes, selected_chat_model
    - _migrate_action_items_to_many_to_many(): Migrates note_id to action_item_notes
    - _migrate_action_items_persons_to_many_to_many(): Migrates assigned_person_id
    - _migrate_note_images_to_uuid(): Converts note_images.id from INTEGER to UUID
    - _migrate_note_meeting_types(): Maps legacy online/onsite meeting_type -> customer

Related Files:
    - app/config.py: Provides DATABASE_URL
    - app/models/*: All ORM models inherit from Base
    - app/api/*: All API endpoints use get_db() dependency

Tables Created:
    - accounts: Customer accounts with person assignments
    - notes: Meeting notes with content and metadata
    - note_assignments: Many-to-many notes ↔ persons
    - note_tags: Many-to-many notes ↔ tags
    - note_images: Image BLOBs attached to notes
    - persons: Team members with roles
    - action_items: Tasks and action items
    - action_item_notes: Many-to-many action_items ↔ notes
    - action_item_persons: Many-to-many action_items ↔ persons
    - user_preferences: User settings (mask names, selected model)
    - ai_settings: Ollama configuration and prompts
"""
import json
import logging
from contextlib import contextmanager
from functools import wraps
from pathlib import Path

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import declarative_base
from sqlalchemy.orm import LoaderCriteriaOption, Session, sessionmaker

from app import branding
from app.config import DATABASE_URL

# A fresh clone has no database/structured/ (it is gitignored); SQLite cannot create the folder itself.
if DATABASE_URL.startswith("sqlite:///") and ":memory:" not in DATABASE_URL:
    Path(DATABASE_URL[len("sqlite:///"):]).parent.mkdir(parents=True, exist_ok=True)

def _ms_from_env(name: str, default: int) -> int:
    try:
        return max(0, int(branding.env(name, str(default))))
    except (TypeError, ValueError):
        return default


# SQLite allows ONE writer at a time (WAL: readers never block). How long a second writer waits is the
# busy timeout, and it differs by who is waiting:
#   * interactive requests (``engine`` / ``SessionLocal``): short, 5 s. A person is waiting; after that the
#     request fails fast with HTTP 503 "database busy, retry" (see ``main.py``) instead of hanging.
#   * background writers (``background_engine`` / ``BackgroundSessionLocal``): long, 30 s. Nobody is waiting,
#     so they queue behind each other and behind interactive writes. They are: the embedding worker and sweep
#     (``services/embedding_queue.py``), the attachment move (``services/attachment_store.py``), the
#     re-embed job (``services/reindex_job.py``) and the scheduled backup/auto-archive/personal-sources jobs.
# Write transactions of the background writers start with ``BEGIN IMMEDIATE`` (``begin_immediate``): the write
# lock is taken up front, where the busy timeout is honoured. A deferred transaction that reads first and
# upgrades to a write later fails at once with "database is locked" (SQLite cannot wait there).
INTERACTIVE_BUSY_TIMEOUT_MS = _ms_from_env("DB_BUSY_TIMEOUT_MS", 5000)
BACKGROUND_BUSY_TIMEOUT_MS = _ms_from_env("DB_BACKGROUND_BUSY_TIMEOUT_MS", 30000)

_CONNECT_ARGS = {"check_same_thread": False} if "sqlite" in DATABASE_URL else {}

# A request keeps its connection until its answer is sent, and for the last step it needs a worker thread. With a limit
# on connections, waiting requests took all worker threads while the finished ones waited for a thread: nothing moved
# for 30 s (#294). So no request waits for a connection; the number of worker threads is the limit. SQLite only opens a file.
_POOL_ARGS = {"max_overflow": -1} if "sqlite" in DATABASE_URL and ":memory:" not in DATABASE_URL else {}

# Create database engine
engine = create_engine(
    DATABASE_URL,
    connect_args=_CONNECT_ARGS,
    echo=False,  # Set to True for SQL query logging
    **_POOL_ARGS,
)

# Second engine on the same file for the background writers (own pool, longer busy timeout).
background_engine = create_engine(DATABASE_URL, connect_args=_CONNECT_ARGS, echo=False)


def _connect_to_current_file(target_engine) -> None:
    """New connections open the file of ``engine.url`` as it is now, so ``use_database`` can point it elsewhere."""

    @event.listens_for(target_engine, "do_connect")
    def _connect(dialect, _record, _cargs, _cparams):
        args, params = dialect.create_connect_args(target_engine.url)
        return dialect.connect(*args, **{**params, **_CONNECT_ARGS})


def use_database(url: str) -> None:
    """Point both engines at another SQLite file (first-start setup, services/data_location.py)."""
    global DATABASE_URL
    DATABASE_URL = url
    for target in (engine, background_engine):
        target.url = make_url(url)
        target.dispose()


if "sqlite" in DATABASE_URL and ":memory:" not in DATABASE_URL:
    _connect_to_current_file(engine)
    _connect_to_current_file(background_engine)



def enable_sqlite_foreign_keys(target_engine, busy_timeout_ms=None):
    """Turn on ``PRAGMA foreign_keys`` for every connection of a SQLite engine.

    SQLite ignores FOREIGN KEY constraints (and so every ``ON DELETE CASCADE`` /
    ``SET NULL``) unless the pragma is set per connection. No-op for other databases.
    """
    if target_engine.url.get_backend_name() != "sqlite":
        return
    timeout_ms = INTERACTIVE_BUSY_TIMEOUT_MS if busy_timeout_ms is None else int(busy_timeout_ms)

    @event.listens_for(target_engine, "connect")
    def _foreign_keys_on(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
            # WAL: readers never block the writer and a backup (online backup API) never blocks writes.
            # synchronous=NORMAL is the documented safe pairing with WAL (a power cut can lose the last
            # commit but never corrupts the file). busy_timeout makes a second writer wait (see the constants
            # above) instead of failing at once with "database is locked". In-memory databases ignore the journal mode.
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute(f"PRAGMA busy_timeout={timeout_ms}")
        finally:
            cursor.close()


enable_sqlite_foreign_keys(engine)
enable_sqlite_foreign_keys(background_engine, BACKGROUND_BUSY_TIMEOUT_MS)


def begin_immediate(connection) -> None:
    """Start the current SQLite transaction as ``BEGIN IMMEDIATE`` (write lock taken now, busy timeout honoured).

    ``connection`` is a SQLAlchemy ``Connection``. Call it before the first statement of a write transaction;
    it does nothing when a transaction is already open on the driver connection (then the lock is whatever
    that transaction already holds) or for other databases.
    """
    if connection.dialect.name != "sqlite":
        return
    raw = connection.connection.dbapi_connection
    if getattr(raw, "in_transaction", False):
        return
    connection.exec_driver_sql("BEGIN IMMEDIATE")


@contextmanager
def begin_without_foreign_keys(target_engine):
    """``engine.begin()`` with FK enforcement switched off for the transaction (SQLite).

    Needed for schema migrations that rebuild a table (create new, copy, DROP old,
    rename): with enforcement on, DROP TABLE performs an implicit DELETE that fires
    ``ON DELETE CASCADE`` / ``SET NULL`` on the child tables and would wipe or detach
    their rows. SQLite ignores ``PRAGMA foreign_keys`` inside a transaction, so it is
    switched before the transaction starts and restored to its previous value after.
    """
    if target_engine.url.get_backend_name() != "sqlite":
        with target_engine.begin() as conn:
            yield conn
        return
    with target_engine.connect() as conn:
        previous = conn.exec_driver_sql("PRAGMA foreign_keys").scalar()
        conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        conn.commit()
        try:
            with conn.begin():
                yield conn
        finally:
            conn.exec_driver_sql(f"PRAGMA foreign_keys={'ON' if previous else 'OFF'}")
            conn.commit()


def _legacy_begin():
    """Transaction for the pre-runner upgrade steps below: FK enforcement off, as it
    always was while they were written. Rows left dangling by that era are repaired
    by migration 0012 once these steps are done."""
    return begin_without_foreign_keys(engine)


# ``session.info`` key: this session also sees the notes in Recently deleted (app/models/note_visibility.py)
INCLUDE_DELETED = "include_deleted_notes"


@contextmanager
def including_deleted_notes(db: Session):
    """Queries of ``db`` also return notes in Recently deleted, and the rows that hang on them, inside this block."""
    before = db.info.get(INCLUDE_DELETED)
    db.info[INCLUDE_DELETED] = True
    try:
        yield
    finally:
        db.info[INCLUDE_DELETED] = before


def sees_deleted_notes(func):
    """Decorator form of ``including_deleted_notes`` for functions that take the session first."""
    @wraps(func)
    def wrapper(db, *args, **kwargs):
        with including_deleted_notes(db):
            return func(db, *args, **kwargs)
    return wrapper


class AppSession(Session):
    def delete(self, instance) -> None:
        """Delete with the complete ORM cascade: also what hangs on notes in Recently deleted, which a collection
        loaded earlier does not hold."""
        state = inspect(instance)
        if state.persistent:
            loaded = [r.key for r in state.mapper.relationships
                      if r.cascade.delete and r.key in state.dict and not state.attrs[r.key].history.has_changes()]
            if loaded:
                self.expire(instance, loaded)
        # a query that hid deleted notes left that rule on the object, for its lazy collections
        state.load_options = tuple(o for o in state.load_options if not isinstance(o, LoaderCriteriaOption))
        with including_deleted_notes(self):
            super().delete(instance)


# Create session factory
SessionLocal = sessionmaker(class_=AppSession, autocommit=False, autoflush=False, bind=engine)
# For background threads (long busy timeout, see above). Never use it inside a request.
BackgroundSessionLocal = sessionmaker(class_=AppSession, autocommit=False, autoflush=False, bind=background_engine)


@event.listens_for(Session, "before_commit")
def _no_commit_after_ai_stop(session) -> None:
    """The user stopped an AI call of this request or job (``ai_activity``): whatever the code does next, for example
    a fallback for a model that "failed", must not reach the database. The commit raises ``AiStopped`` instead and the
    session is rolled back by its owner. Requests and jobs without a stopped AI call are not affected."""
    from app.services import ai_activity

    scope = ai_activity.current_scope()
    if scope is not None and scope.interrupted:
        raise ai_activity.AiStopped()

# Base class for models
Base = declarative_base()


def get_db():
    """Dependency for getting database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """Initialize database by creating all tables."""
    # Import all models to ensure they're registered with Base.metadata
    # This is critical for SQLAlchemy to know about all tables
    from app.models import (  # noqa: F401
        Account, Note, NoteAssignment, NoteTag, NoteImage, Person, Customer,
        UserPreference, ActionItem, ActionItemStatus, ActionItemNote,
        ActionItemPerson, AISettings, Cluster, Role, ProductHighlight, BackupSettings, ActivitySettings,
        LinkedInContact, LinkedInOutreach,
    )

    Base.metadata.create_all(bind=engine)

    # Schema/data upgrades run as tracked migrations (app/migrations); history is
    # visible in Settings → Admin.
    # A keyword index made by a newer SQLite (a database brought from a Mac into Docker, a restore, the example
    # data) may have a tokenizer this build cannot open; note writes in the migrations would fail on it. It is
    # removed here and rebuilt by ensure_fts_at_startup below. Never raises.
    from app.services.fts_service import drop_unreadable_fts_at_startup
    drop_unreadable_fts_at_startup(engine)

    from app.migrations import run_migrations
    migration_result = run_migrations(engine)

    # Pre-migration copies: keep the newest 3 and anything younger than 14 days (never the newest one),
    # only after a successful upgrade. Never raises.
    if not migration_result.get("failed"):
        try:
            from app.services import storage_maintenance
            storage_maintenance.prune_migration_backups_for_engine(engine)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger(__name__).warning("Migration copy clean-up skipped: %s", exc)

    # Refresh the query planner statistics (cheap, SQLite's own recommendation for long-lived connections).
    try:
        if engine.url.get_backend_name() == "sqlite":
            with engine.connect() as _conn:
                _conn.execute(text("PRAGMA optimize"))
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("PRAGMA optimize skipped: %s", exc)

    # Change history: the single after_flush hook that writes entity_events (table exists now).
    try:
        from app.services.entity_history import install_hooks
        install_hooks()
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("History hook setup skipped: %s", exc)

    # Keyword index: cleaned-content hooks, and (re)create the FTS table when the build supports it
    # but migration 0013 ran earlier on a build that did not. Never raises.
    try:
        from app.services.fts_service import ensure_fts_at_startup, install_note_sync_hooks
        install_note_sync_hooks()
        ensure_fts_at_startup(engine)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("Keyword index setup skipped: %s", exc)


def run_legacy_schema_upgrades():
    """The idempotent upgrades that predate the migration runner.

    Executed by migration ``0001_baseline_schema``. Do not add new steps here:
    create a numbered script in app/migrations/scripts instead.
    """
    _ensure_account_salesforce_column()
    _ensure_user_preference_columns()
    _migrate_action_items_to_many_to_many()
    _migrate_action_items_persons_to_many_to_many()
    _migrate_note_images_to_uuid()
    _ensure_account_icon_color_columns()
    _ensure_clusters_tables()
    _ensure_customers_tables()
    _ensure_roles_and_assignments()
    _migrate_note_meeting_types()
    _ensure_note_sensitive_column()
    _ensure_note_file_columns()
    _ensure_ai_settings_prompt_columns()


def _ensure_note_file_columns():
    """Add generalized-attachment columns to note_images table if needed (sqlite only).

    Mirrors _ensure_note_sensitive_column(): PRAGMA table_info guard plus an
    idempotent ALTER TABLE ADD COLUMN per missing column. All new columns are
    nullable so existing image rows keep working unchanged.
    """
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            columns = conn.execute(text("PRAGMA table_info(note_images)")).fetchall()
            column_names = {row[1] for row in columns}
            if "kind" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN kind VARCHAR DEFAULT 'image'")
                )
            if "size_bytes" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN size_bytes INTEGER")
                )
            if "vectorize" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN vectorize BOOLEAN DEFAULT 0")
                )
            if "extracted_text" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN extracted_text TEXT")
                )
            if "extraction_status" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN extraction_status VARCHAR")
                )
            if "original_filename" not in column_names:
                conn.execute(
                    text("ALTER TABLE note_images ADD COLUMN original_filename VARCHAR")
                )
        except Exception:
            # Table might not exist yet, which is fine - it will be created by Base.metadata.create_all
            pass


def _ensure_ai_settings_prompt_columns():
    """Add missing editable prompt columns to ai_settings table (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    from app.models.ai_settings import (
        DEFAULT_MANAGER_REPORT_PROMPT,
        DEFAULT_ACTION_ITEM_SUMMARY_PROMPT,
        DEFAULT_TITLE_PROMPT_DE,
        DEFAULT_TITLE_PROMPT_EN,
        DEFAULT_RAG_CHAT_PROMPT,
        DEFAULT_CLASSIFICATION_PROMPT,
        DEFAULT_DOCUMENT_SUMMARY_PROMPT,
        DEFAULT_MANAGER_REPORT_QUICK_PROMPTS,
    )

    column_defaults = {
        "manager_report_prompt": DEFAULT_MANAGER_REPORT_PROMPT,
        "action_item_summary_prompt": DEFAULT_ACTION_ITEM_SUMMARY_PROMPT,
        "title_prompt_de": DEFAULT_TITLE_PROMPT_DE,
        "title_prompt_en": DEFAULT_TITLE_PROMPT_EN,
        "rag_chat_prompt": DEFAULT_RAG_CHAT_PROMPT,
        "classification_prompt": DEFAULT_CLASSIFICATION_PROMPT,
        "document_summary_prompt": DEFAULT_DOCUMENT_SUMMARY_PROMPT,
        "manager_report_quick_prompts": DEFAULT_MANAGER_REPORT_QUICK_PROMPTS,
    }

    from app.models.ai_settings import LEGACY_RAG_CHAT_PROMPT

    with _legacy_begin() as conn:
        try:
            columns = conn.execute(text("PRAGMA table_info(ai_settings)")).fetchall()
            column_names = {row[1] for row in columns}
            for name, default_value in column_defaults.items():
                if name not in column_names:
                    conn.execute(
                        text(f"ALTER TABLE ai_settings ADD COLUMN {name} TEXT")
                    )
                    conn.execute(
                        text(f"UPDATE ai_settings SET {name} = :val WHERE {name} IS NULL"),
                        {"val": default_value},
                    )
            # Upgrade the RAG template from the legacy base-only default to the
            # full editable template, but only for rows the user hasn't edited.
            conn.execute(
                text("UPDATE ai_settings SET rag_chat_prompt = :new WHERE rag_chat_prompt = :old"),
                {"new": DEFAULT_RAG_CHAT_PROMPT, "old": LEGACY_RAG_CHAT_PROMPT},
            )
        except Exception:
            # Table might not exist yet, which is fine - it will be created by Base.metadata.create_all
            pass


def _ensure_note_sensitive_column():
    """Add missing is_sensitive column to notes table if needed (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            columns = conn.execute(text("PRAGMA table_info(notes)")).fetchall()
            column_names = {row[1] for row in columns}
            if "is_sensitive" not in column_names:
                conn.execute(
                    text("ALTER TABLE notes ADD COLUMN is_sensitive BOOLEAN DEFAULT 0 NOT NULL")
                )
        except Exception:
            # Table might not exist yet, which is fine - it will be created by Base.metadata.create_all
            pass


def _ensure_account_salesforce_column():
    """Add Salesforce link column if missing (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(accounts)")).fetchall()
        column_names = {row[1] for row in columns}
        if "salesforce_opportunities_link" not in column_names:
            conn.execute(
                text("ALTER TABLE accounts ADD COLUMN salesforce_opportunities_link VARCHAR")
            )
        if "salesforce_opportunities_links" not in column_names:
            conn.execute(
                text("ALTER TABLE accounts ADD COLUMN salesforce_opportunities_links TEXT")
            )
            rows = conn.execute(
                text(
                    "SELECT id, salesforce_opportunities_link FROM accounts "
                    "WHERE salesforce_opportunities_link IS NOT NULL"
                )
            ).fetchall()
            for row in rows:
                conn.execute(
                    text(
                        "UPDATE accounts SET salesforce_opportunities_links = :links "
                        "WHERE id = :id"
                    ),
                    {"links": json.dumps([row[1]]), "id": row[0]},
                )
        if "salesforce_opportunities" not in column_names:
            conn.execute(
                text("ALTER TABLE accounts ADD COLUMN salesforce_opportunities TEXT")
            )


def _ensure_user_preference_columns():
    """Add missing columns to user_preferences table if needed (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            columns = conn.execute(text("PRAGMA table_info(user_preferences)")).fetchall()
            column_names = {row[1] for row in columns}
            if "only_accounts_with_notes" not in column_names:
                conn.execute(
                    text("ALTER TABLE user_preferences ADD COLUMN only_accounts_with_notes BOOLEAN DEFAULT 0")
                )
            if "selected_chat_model" not in column_names:
                conn.execute(
                    text("ALTER TABLE user_preferences ADD COLUMN selected_chat_model VARCHAR(100)")
                )
        except Exception:
            # Table might not exist yet, which is fine - it will be created by Base.metadata.create_all
            pass


def _migrate_action_items_to_many_to_many():
    """Migrate action_items from single note_id to many-to-many relationship (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            # Check if action_items table exists and has note_id column
            columns = conn.execute(text("PRAGMA table_info(action_items)")).fetchall()
            column_names = {row[1] for row in columns}
            
            if "note_id" in column_names:
                # Migrate existing note_id values to action_item_notes table
                action_items_with_notes = conn.execute(
                    text("SELECT id, note_id FROM action_items WHERE note_id IS NOT NULL")
                ).fetchall()
                
                for action_item_id, note_id in action_items_with_notes:
                    # Check if relationship already exists
                    existing = conn.execute(
                        text(
                            "SELECT 1 FROM action_item_notes WHERE action_item_id = :action_item_id AND note_id = :note_id"
                        ),
                        {"action_item_id": action_item_id, "note_id": note_id},
                    ).fetchone()
                    
                    if not existing:
                        conn.execute(
                            text(
                                "INSERT INTO action_item_notes (action_item_id, note_id) VALUES (:action_item_id, :note_id)"
                            ),
                            {"action_item_id": action_item_id, "note_id": note_id},
                        )
                
                # Note: We don't drop the note_id column to avoid breaking existing code
                # It will be ignored by the new model
        except Exception as e:
            # Table might not exist yet, or migration already done
            logger = logging.getLogger(__name__)
            logger.debug(f"Action items migration: {e}")
            pass


def _migrate_action_items_persons_to_many_to_many():
    """Migrate action_items from single assigned_person_id to many-to-many relationship (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            # Check if action_items table exists and has assigned_person_id column
            columns = conn.execute(text("PRAGMA table_info(action_items)")).fetchall()
            column_names = {row[1] for row in columns}
            
            if "assigned_person_id" in column_names:
                # Migrate existing assigned_person_id values to action_item_persons table
                action_items_with_persons = conn.execute(
                    text("SELECT id, assigned_person_id FROM action_items WHERE assigned_person_id IS NOT NULL")
                ).fetchall()
                
                for action_item_id, person_id in action_items_with_persons:
                    # Check if relationship already exists
                    existing = conn.execute(
                        text(
                            "SELECT 1 FROM action_item_persons WHERE action_item_id = :action_item_id AND person_id = :person_id"
                        ),
                        {"action_item_id": action_item_id, "person_id": person_id},
                    ).fetchone()
                    
                    if not existing:
                        conn.execute(
                            text(
                                "INSERT INTO action_item_persons (action_item_id, person_id) VALUES (:action_item_id, :person_id)"
                            ),
                            {"action_item_id": action_item_id, "person_id": person_id},
                        )
                
                # Note: We don't drop the assigned_person_id column to avoid breaking existing code
                # It will be ignored by the new model
        except Exception as e:
            # Table might not exist yet, or migration already done
            logger = logging.getLogger(__name__)
            logger.debug(f"Action items persons migration: {e}")
            pass


def _migrate_note_images_to_uuid():
    """Migrate note_images table from Integer ID to UUID String ID (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            # Check if note_images table exists
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='note_images'"))
            if not result.fetchone():
                # Table doesn't exist yet, it will be created with UUID
                return
            
            # Check current table structure
            columns = conn.execute(text("PRAGMA table_info(note_images)")).fetchall()
            column_names = {row[1]: row[2] for row in columns}  # name: type mapping
            
            # If table has INTEGER id, we need to migrate
            if "id" in column_names and column_names["id"] == "INTEGER":
                logger = logging.getLogger(__name__)
                logger.info("Migrating note_images table from INTEGER to UUID...")
                
                # Create new table with UUID
                conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS note_images_new (
                        id TEXT PRIMARY KEY,
                        note_id INTEGER,
                        filename TEXT NOT NULL,
                        mime_type TEXT NOT NULL,
                        data BLOB NOT NULL,
                        created_at TIMESTAMP,
                        FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
                    )
                """))
                
                # Migrate existing data (generate UUIDs for existing records)
                import uuid as uuid_module
                existing_images = conn.execute(text("SELECT id, note_id, filename, mime_type, data, created_at FROM note_images")).fetchall()
                for img in existing_images:
                    new_uuid = str(uuid_module.uuid4())
                    conn.execute(
                        text("""
                            INSERT INTO note_images_new (id, note_id, filename, mime_type, data, created_at)
                            VALUES (:id, :note_id, :filename, :mime_type, :data, :created_at)
                        """),
                        {
                            "id": new_uuid,
                            "note_id": img[1],
                            "filename": img[2],
                            "mime_type": img[3],
                            "data": img[4],
                            "created_at": img[5],
                        },
                    )
                
                # Drop old table and rename new one
                conn.execute(text("DROP TABLE note_images"))
                conn.execute(text("ALTER TABLE note_images_new RENAME TO note_images"))
                
                logger.info("Successfully migrated note_images table to UUID")
        except Exception as e:
            # Table might not exist yet, or migration already done
            logger = logging.getLogger(__name__)
            logger.debug(f"Note images UUID migration: {e}")
            pass


def _migrate_note_meeting_types():
    """Migrate legacy note meeting_type values to the new taxonomy (sqlite only).

    Taxonomy (5 values): customer / onsite / partner / internal / generic.
        - internal: Internal (no customer contact)
        - customer: Customer (remote)
        - onsite:   On-site Customer (shows/captures LOCATION)
        - partner:  Partner
        - generic:  Generic (no interaction)

    Migration steps (both idempotent, sqlite-guarded):
      1. UPDATE notes SET meeting_type='customer' WHERE meeting_type='online'
         (legacy 'online' is the remote-customer hue).
      2. UPDATE notes SET meeting_type='onsite'
         WHERE meeting_type='customer' AND location_visited=1
         (recovers on-site notes from the location_visited flag even if a
          prior migration already collapsed online/onsite -> customer).

    internal / partner / onsite / generic are otherwise left untouched.
    Fully idempotent: re-running affects 0 rows once data is migrated.
    """
    if "sqlite" not in DATABASE_URL:
        return
    logger = logging.getLogger(__name__)
    with _legacy_begin() as conn:
        try:
            # Guard: only run if the notes table has a meeting_type column.
            columns = conn.execute(text("PRAGMA table_info(notes)")).fetchall()
            column_names = {row[1] for row in columns}
            if "meeting_type" not in column_names:
                return

            # Step 1: legacy 'online' -> 'customer' (remote customer).
            result = conn.execute(
                text(
                    "UPDATE notes SET meeting_type = 'customer' "
                    "WHERE meeting_type = 'online'"
                )
            )
            if result.rowcount:
                logger.info(
                    f"Migrated {result.rowcount} note(s) meeting_type "
                    f"online -> customer"
                )

            # Step 2: recover on-site notes from location_visited.
            # Guard on the location_visited column existing.
            if "location_visited" in column_names:
                result = conn.execute(
                    text(
                        "UPDATE notes SET meeting_type = 'onsite' "
                        "WHERE meeting_type = 'customer' AND location_visited = 1"
                    )
                )
                if result.rowcount:
                    logger.info(
                        f"Recovered {result.rowcount} on-site note(s) "
                        f"meeting_type customer -> onsite (location_visited=1)"
                    )
        except Exception as e:
            logger.debug(f"Note meeting_type migration: {e}")
            pass


def _ensure_account_icon_color_columns():
    """Add icon_name, color, and icon_color columns to accounts table if missing (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    with _legacy_begin() as conn:
        try:
            columns = conn.execute(text("PRAGMA table_info(accounts)")).fetchall()
            column_names = {row[1] for row in columns}
            if "icon_name" not in column_names:
                conn.execute(
                    text("ALTER TABLE accounts ADD COLUMN icon_name VARCHAR(50)")
                )
            if "color" not in column_names:
                conn.execute(
                    text("ALTER TABLE accounts ADD COLUMN color VARCHAR(7)")
                )
            if "icon_color" not in column_names:
                conn.execute(
                    text("ALTER TABLE accounts ADD COLUMN icon_color VARCHAR(7)")
                )
        except Exception as e:
            logger = logging.getLogger(__name__)
            logger.debug(f"Account icon/color migration: {e}")
            pass


def _ensure_clusters_tables():
    """Ensure clusters and account_clusters tables exist and migrate regional_zuordnung data (sqlite only)."""
    if "sqlite" not in DATABASE_URL:
        return
    logger = logging.getLogger(__name__)
    
    with _legacy_begin() as conn:
        try:
            clusters_created = False
            # Check if clusters table exists
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='clusters'"))
            if not result.fetchone():
                # Create clusters table
                conn.execute(text("""
                    CREATE TABLE clusters (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR(200) NOT NULL UNIQUE,
                        description VARCHAR(500),
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                logger.info("Created clusters table")
                clusters_created = True
            
            # Check if account_clusters table exists
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='account_clusters'"))
            if not result.fetchone():
                # Create account_clusters association table
                conn.execute(text("""
                    CREATE TABLE account_clusters (
                        account_id INTEGER NOT NULL,
                        cluster_id INTEGER NOT NULL,
                        PRIMARY KEY (account_id, cluster_id),
                        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE,
                        FOREIGN KEY (cluster_id) REFERENCES clusters(id) ON DELETE CASCADE
                    )
                """))
                logger.info("Created account_clusters table")
            
            # Migrate existing regional_zuordnung values to clusters
            # Only run if no clusters exist yet (first time migration)
            cluster_count_result = conn.execute(text("SELECT COUNT(*) FROM clusters")).fetchone()
            cluster_count = cluster_count_result[0] if cluster_count_result else 0
            if cluster_count == 0:
                logger.info("Migrating regional_zuordnung values to clusters...")
                
                # Get all unique regional_zuordnung values
                regional_values = conn.execute(
                    text("SELECT DISTINCT regional_zuordnung FROM accounts WHERE regional_zuordnung IS NOT NULL AND regional_zuordnung != ''")
                ).fetchall()
                
                cluster_map = {}  # Map regional_zuordnung -> cluster_id
                
                for (regional_value,) in regional_values:
                    if not regional_value:
                        continue
                    
                    # Check if cluster already exists
                    existing = conn.execute(
                        text("SELECT id FROM clusters WHERE name = :name"),
                        {"name": regional_value}
                    ).fetchone()
                    
                    if existing:
                        cluster_map[regional_value] = existing[0]
                        logger.info(f"Cluster '{regional_value}' already exists (ID: {existing[0]})")
                    else:
                        # Create cluster from regional_zuordnung value
                        # Use the regional_zuordnung as the cluster name
                        try:
                            conn.execute(
                                text("INSERT INTO clusters (name, description) VALUES (:name, :description)"),
                                {"name": regional_value, "description": f"Migrated from regional_zuordnung: {regional_value}"}
                            )
                            # SQLite doesn't support RETURNING, so we need to get the last insert id
                            cluster_id_result = conn.execute(text("SELECT last_insert_rowid()")).fetchone()
                            cluster_id = cluster_id_result[0] if cluster_id_result else None
                            if cluster_id:
                                cluster_map[regional_value] = cluster_id
                            else:
                                logger.warning(f"Failed to get cluster ID for '{regional_value}'")
                            logger.info(f"Created cluster '{regional_value}' (ID: {cluster_id})")
                        except Exception as e:
                            logger.warning(f"Failed to create cluster '{regional_value}': {e}")
                
                # Link accounts to clusters based on regional_zuordnung
                for regional_value, cluster_id in cluster_map.items():
                    accounts = conn.execute(
                        text("SELECT id FROM accounts WHERE regional_zuordnung = :regional"),
                        {"regional": regional_value}
                    ).fetchall()
                    
                    for (account_id,) in accounts:
                        # Check if relationship already exists
                        existing = conn.execute(
                            text("SELECT 1 FROM account_clusters WHERE account_id = :account_id AND cluster_id = :cluster_id"),
                            {"account_id": account_id, "cluster_id": cluster_id}
                        ).fetchone()
                        
                        if not existing:
                            conn.execute(
                                text("INSERT INTO account_clusters (account_id, cluster_id) VALUES (:account_id, :cluster_id)"),
                                {"account_id": account_id, "cluster_id": cluster_id}
                            )
                    
                    logger.info(f"Linked {len(accounts)} account(s) to cluster '{regional_value}'")
                
                logger.info(f"Migration completed: Created {len(cluster_map)} clusters and linked accounts")
        except Exception as e:
            logger = logging.getLogger(__name__)
            logger.error(f"Clusters tables migration error: {e}", exc_info=True)
            # Don't fail completely - tables might already exist
            pass


def _ensure_customers_tables():
    """Ensure the customers table and its 3 join tables exist (sqlite only).

    Idempotent migration mirroring _ensure_clusters_tables. Creates:
      - customers (external customer contacts)
      - customer_accounts (customers <-> accounts)
      - note_customers (notes <-> customers)
      - action_item_customers (action_items <-> customers)
    """
    if "sqlite" not in DATABASE_URL:
        return
    logger = logging.getLogger(__name__)

    with _legacy_begin() as conn:
        try:
            # customers table
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='customers'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE customers (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR NOT NULL,
                        title VARCHAR,
                        email VARCHAR,
                        phone VARCHAR,
                        address VARCHAR,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_customers_id ON customers (id)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_customers_name ON customers (name)"))
                logger.info("Created customers table")

            # customer_accounts association table
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='customer_accounts'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE customer_accounts (
                        customer_id INTEGER NOT NULL,
                        account_id INTEGER NOT NULL,
                        PRIMARY KEY (customer_id, account_id),
                        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
                        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
                    )
                """))
                logger.info("Created customer_accounts table")

            # note_customers association table
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='note_customers'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE note_customers (
                        note_id INTEGER NOT NULL,
                        customer_id INTEGER NOT NULL,
                        PRIMARY KEY (note_id, customer_id),
                        FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
                        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
                    )
                """))
                logger.info("Created note_customers table")

            # action_item_customers association table
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='action_item_customers'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE action_item_customers (
                        action_item_id INTEGER NOT NULL,
                        customer_id INTEGER NOT NULL,
                        PRIMARY KEY (action_item_id, customer_id),
                        FOREIGN KEY (action_item_id) REFERENCES action_items(id) ON DELETE CASCADE,
                        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
                    )
                """))
                logger.info("Created action_item_customers table")
        except Exception as e:
            logger.error(f"Customers tables migration error: {e}", exc_info=True)
            # Don't fail completely - tables might already exist
            pass


# Canonical seed roles (PascalCase). Order matters only for stable seeding.
_CANONICAL_ROLES = [
    "CrossSalesManager",
    "SalesProfessional",
    "ATL",
    "DataPlatformSales",
    "AITechsales",
    "DataTechsales",
    "BusinessAutomationTechsales",
    "SecurityTechsales",
    "Architect",
]

# Mapping of legacy per-role slot columns on the accounts table to the
# canonical role name they represent. Used only to backfill person_accounts.
_LEGACY_SLOT_COLUMNS = [
    "cross_sales_manager_id",
    "sales_professional_id",
    "atl_id",
    "data_platform_sales_id",
    "ai_techsales_id",
    "data_techsales_id",
    "business_automation_techsales_id",
    "security_techsales_id",
    "architect_id",
]


def _ensure_roles_and_assignments():
    """Ensure roles + person_accounts tables exist, seed canonical roles, add
    persons.role_id, backfill role_id from role_type, and convert legacy
    per-role slot columns on accounts into person_accounts rows (sqlite only).

    Fully idempotent: re-running performs no duplicate work.
    """
    if "sqlite" not in DATABASE_URL:
        return
    logger = logging.getLogger(__name__)

    with _legacy_begin() as conn:
        try:
            # (a) Create roles table if missing
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='roles'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE roles (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR(200) NOT NULL UNIQUE,
                        description VARCHAR(500),
                        color VARCHAR(7),
                        icon_name VARCHAR(50),
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                logger.info("Created roles table")

            # (a) Create person_accounts association table if missing
            result = conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name='person_accounts'"))
            if not result.fetchone():
                conn.execute(text("""
                    CREATE TABLE person_accounts (
                        person_id INTEGER NOT NULL,
                        account_id INTEGER NOT NULL,
                        PRIMARY KEY (person_id, account_id),
                        FOREIGN KEY (person_id) REFERENCES persons(id) ON DELETE CASCADE,
                        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
                    )
                """))
                logger.info("Created person_accounts table")

            # (b) Seed canonical roles if the roles table is empty
            role_count_result = conn.execute(text("SELECT COUNT(*) FROM roles")).fetchone()
            role_count = role_count_result[0] if role_count_result else 0
            if role_count == 0:
                logger.info("Seeding canonical roles...")
                for role_name in _CANONICAL_ROLES:
                    conn.execute(
                        text("INSERT OR IGNORE INTO roles (name) VALUES (:name)"),
                        {"name": role_name},
                    )
                logger.info(f"Seeded {len(_CANONICAL_ROLES)} canonical roles")

            # (c) Add persons.role_id column if missing
            person_columns = conn.execute(text("PRAGMA table_info(persons)")).fetchall()
            person_column_names = {row[1] for row in person_columns}
            if "role_id" not in person_column_names:
                conn.execute(text("ALTER TABLE persons ADD COLUMN role_id INTEGER REFERENCES roles(id)"))
                logger.info("Added persons.role_id column")

            # Build role name -> id map (role_type values are already PascalCase canonical)
            role_rows = conn.execute(text("SELECT id, name FROM roles")).fetchall()
            role_id_by_name = {name: rid for (rid, name) in role_rows}

            # (d) Backfill persons.role_id by matching role_type to roles.name
            #     Only touch rows where role_id is still NULL (idempotent).
            persons_to_match = conn.execute(
                text("SELECT id, role_type FROM persons WHERE role_id IS NULL AND role_type IS NOT NULL")
            ).fetchall()
            backfilled = 0
            for person_id, role_type in persons_to_match:
                if not role_type:
                    continue
                role_id = role_id_by_name.get(role_type)
                if role_id is not None:
                    conn.execute(
                        text("UPDATE persons SET role_id = :role_id WHERE id = :id"),
                        {"role_id": role_id, "id": person_id},
                    )
                    backfilled += 1
            if backfilled:
                logger.info(f"Backfilled role_id for {backfilled} person(s)")

            # (d2) Relax the legacy persons.role_type NOT NULL constraint.
            #      role_id is now the source of truth and persons may be created
            #      with no role_type at all. SQLite can't ALTER a column's
            #      nullability in place, so detect the constraint and rebuild the
            #      table once. Idempotent: only runs while role_type is NOT NULL.
            person_cols = conn.execute(text("PRAGMA table_info(persons)")).fetchall()
            # PRAGMA table_info columns: cid(0), name(1), type(2), notnull(3), dflt(4), pk(5)
            role_type_col = next((c for c in person_cols if c[1] == "role_type"), None)
            if role_type_col is not None and role_type_col[3] == 1:
                logger.info("Rebuilding persons table to make role_type nullable...")
                # FK enforcement is off for this transaction (see _legacy_begin), so the
                # DROP below does not cascade into person_accounts / note_assignments.
                conn.execute(text("""
                    CREATE TABLE persons_new (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR NOT NULL,
                        role_type VARCHAR,
                        role_id INTEGER REFERENCES roles(id),
                        show_in_main_filter BOOLEAN NOT NULL DEFAULT 0,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                conn.execute(text("""
                    INSERT INTO persons_new (id, name, role_type, role_id, show_in_main_filter, created_at)
                    SELECT id, name, role_type, role_id, show_in_main_filter, created_at FROM persons
                """))
                conn.execute(text("DROP TABLE persons"))
                conn.execute(text("ALTER TABLE persons_new RENAME TO persons"))
                conn.execute(text("CREATE INDEX ix_persons_id ON persons (id)"))
                conn.execute(text("CREATE INDEX ix_persons_name ON persons (name)"))
                conn.execute(text("CREATE INDEX ix_persons_role_type ON persons (role_type)"))
                conn.execute(text("CREATE INDEX ix_persons_role_id ON persons (role_id)"))
                conn.execute(text("CREATE INDEX ix_persons_show_in_main_filter ON persons (show_in_main_filter)"))
                logger.info("persons.role_type is now nullable")

            # (e) Convert each legacy slot column on accounts into person_accounts rows.
            #     The ORM no longer maps these columns, so read them via raw SQL.
            account_columns = conn.execute(text("PRAGMA table_info(accounts)")).fetchall()
            account_column_names = {row[1] for row in account_columns}
            present_slots = [c for c in _LEGACY_SLOT_COLUMNS if c in account_column_names]
            if present_slots:
                select_cols = ", ".join(["id"] + present_slots)
                account_rows = conn.execute(
                    text(f"SELECT {select_cols} FROM accounts")
                ).fetchall()
                inserted = 0
                for row in account_rows:
                    account_id = row[0]
                    for idx, slot in enumerate(present_slots, start=1):
                        person_id = row[idx]
                        if person_id is None:
                            continue
                        # INSERT OR IGNORE makes this idempotent against the composite PK
                        res = conn.execute(
                            text(
                                "INSERT OR IGNORE INTO person_accounts (person_id, account_id) "
                                "VALUES (:person_id, :account_id)"
                            ),
                            {"person_id": person_id, "account_id": account_id},
                        )
                        if res.rowcount:
                            inserted += 1
                if inserted:
                    logger.info(f"Backfilled {inserted} person_accounts row(s) from legacy slot columns")
        except Exception as e:
            logger.error(f"Roles and assignments migration error: {e}", exc_info=True)
            # Don't fail completely - tables/columns might already exist
            pass
