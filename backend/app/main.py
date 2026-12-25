"""
FastAPI Application Entry Point
===============================

This is the main entry point for the Bublex API.

Architecture:
    - Initializes FastAPI application with CORS middleware
    - Registers all API routers (accounts, notes, persons, ai, etc.)
    - Initializes database on startup via lifespan context manager
    - Starts background backup scheduler for daily database backups

Related Files:
    - app/config.py: Configuration constants (CORS origins, API prefix, backup settings)
    - app/database.py: Database connection and initialization
    - app/api/*: All API endpoint routers
    - scripts/backup_databases.py: Backup script for SQLite and Milvus

API Routes Registered:
    - /api/accounts: Account CRUD operations
    - /api/notes: Note CRUD operations
    - /api/persons: Person management
    - /api/clusters: Cluster/group management
    - /api/ai: AI chat and Ollama integration
    - /api/import: CSV import (uploaded file)
    - /api/user-preferences: User settings
    - /api/action-items: Action item management
    - /api/search: Full-text and semantic search
    - /api/images: Image upload/retrieve (BLOB storage)
    - /api/ai-settings: AI configuration management

Usage:
    uvicorn app.main:app --reload
"""
import threading
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, OperationalError

from app.services import ai_status
from app.services import ai_activity
from app.services.ai_activity import AiStopped
from app.services.ai_status import AiUnavailableError
from app.services import vector_store
from app.services.vector_store import VectorStoreOffError
from app.services.text_generation import TextGenerationError
from app.sponsor import NoteLimitReached
from app.services.connections.store import StoreUnreadable
import schedule

from app.api import accounts, notes, persons, customers, ai, import_api, user_preferences, action_items, recurring_action_items, search, images, ai_settings, debug, clusters, roles, product_highlights, database, statistics, backup_settings, filesystem, manager_report, opportunities, note_links, note_templates, user_activity, note_versions, mcp, admin, prompts, index_health, activity_settings, email_capture, voice, duplicates, saved_views, calendar, mcp_settings, notifications, starter, account_export, personal_sources, linkedin, agent, cleanup, attachment_storage, webhooks, setup
from app.config import API_V1_PREFIX, CORS_ORIGINS, AUTO_ARCHIVE_TIME
from app import frontend_static
from app.database import init_db
from app.logging_config import setup_file_logging
# Import debug module to initialize log streamer
import app.api.debug  # This sets up the log streamer handler

logger = logging.getLogger(__name__)

# Set up file logging early
log_files = setup_file_logging()


def start_backup_scheduler():
    """Start the backup and log cleanup scheduler in a background thread."""
    def run_backup():
        """Run the backup script with user-configured settings from database (fixed 2026-02-16 to use configured path instead of defaults)."""
        try:
            from scripts.backup_databases import run_backup as execute_backup
            from app.database import SessionLocal
            from app.models.backup_settings import BackupSettings as BackupSettingsModel
            from app.config import BACKUP_DIR, BACKUP_RETENTION_DAYS, DATA_LOCATION_MISSING

            if DATA_LOCATION_MISSING is not None:
                logger.warning("Scheduled backup skipped: the data folder %s was not found", DATA_LOCATION_MISSING)
                return
            
            # Get backup settings from database
            db = SessionLocal()
            try:
                settings = db.query(BackupSettingsModel).filter(BackupSettingsModel.id == 1).first()
                
                if settings and settings.backup_enabled:
                    # Use user-configured settings
                    backup_dir = settings.backup_directory
                    retention_days = settings.retention_days
                    logger.info(f"Running scheduled backup with user settings: {backup_dir}")
                else:
                    # Use default settings if not configured or disabled
                    if settings and not settings.backup_enabled:
                        logger.info("Scheduled backup skipped: backups are disabled in settings")
                        return
                    backup_dir = BACKUP_DIR
                    retention_days = BACKUP_RETENTION_DAYS
                    logger.info(f"Running scheduled backup with default settings: {backup_dir}")
                
                # Execute backup
                sqlite_backup, _ = execute_backup(
                    backup_dir=backup_dir,
                    retention_days=retention_days,
                    encrypt=bool(settings and settings.encrypt_backups),
                )
                
                # Update last backup time (only when the SQLite backup was created and verified)
                if settings and sqlite_backup:
                    from datetime import datetime
                    settings.last_backup_at = datetime.now()
                    db.commit()
            finally:
                db.close()
                
        except Exception as e:
            logger.error(f"Backup failed: {e}", exc_info=True)
    
    def run_log_cleanup():
        """Run the log cleanup service."""
        try:
            from app.services.log_cleanup_service import cleanup_all_logs
            cleanup_all_logs()
        except Exception as e:
            logger.error(f"Log cleanup failed: {e}", exc_info=True)
    
    def run_recurring_action_items():
        """Generate action items from recurring templates."""
        try:
            from app.services.recurring_action_items_service import generate_action_items_from_recurring
            count = generate_action_items_from_recurring()
            logger.info(f"Generated {count} action items from recurring templates")
        except Exception as e:
            logger.error(f"Recurring action items generation failed: {e}", exc_info=True)
    
    def run_auto_archive():
        """Archive completed activities older than the configured number of days."""
        from app.services.auto_archive import run_scheduled
        run_scheduled()  # logs its own failures

    def run_email_watcher():
        """Import .eml files from the configured folder (only when the email_watcher flag is on)."""
        from app.services.email_watcher import run_scheduled
        run_scheduled()  # logs its own failures

    def run_history_prune():
        """Remove change-history rows older than the retention period (logs the count)."""
        from app.services.entity_history import run_scheduled as prune_history
        prune_history()  # logs its own failures

    def scheduler_loop():
        """Run the scheduler loop."""
        while True:
            schedule.run_pending()  # first: a backup that is due now still runs when its time was just changed
            backup_schedule.sync(run_backup)  # the time saved in Settings may have changed
            backup_schedule.wake.wait(60)  # every minute, or at once after a change of the backup time
            backup_schedule.wake.clear()
    
    # Daily backup at the time saved in Settings
    from app.services import backup_schedule
    backup_schedule.sync(run_backup)
    
    # Schedule log cleanup every 4 hours
    schedule.every(4).hours.do(run_log_cleanup)
    logger.info("Log cleanup scheduler started. Cleanup runs every 4 hours (keeps last 8 hours)")
    
    # Schedule recurring action items generation every day at 6:00 AM
    schedule.every().day.at("06:00").do(run_recurring_action_items)
    logger.info("Recurring action items scheduler started. Generation runs daily at 06:00")
    
    # Schedule auto-archive of old completed activities daily, after the backup
    schedule.every().day.at(AUTO_ARCHIVE_TIME).do(run_auto_archive)
    logger.info(f"Auto-archive scheduler started. Runs daily at {AUTO_ARCHIVE_TIME}")

    # Optional e-mail folder watcher (does nothing unless the email_watcher feature is switched on)
    schedule.every(5).minutes.do(run_email_watcher)

    # Task sync (does nothing unless the task_sync feature is on and the person started it); in its own thread, because a
    # slow task app must not hold up a backup
    def run_task_sync():
        from app.services.task_sync import run_scheduled
        threading.Thread(target=run_scheduled, name="task-sync", daemon=True).start()

    schedule.every(5).minutes.do(run_task_sync)

    # Personal sources: weekly (or daily) sync at the configured time, caught up when the Mac was asleep
    def run_personal_sources():
        from app.services.personal_sources_schedule import run_if_due
        run_if_due()  # logs its own failures

    schedule.every(15).minutes.do(run_personal_sources)

    schedule.every().day.at(AUTO_ARCHIVE_TIME).do(run_history_prune)

    # Sponsor token: fetch a fresh one when it ends soon (only with a token page configured and the refresh on;
    # sends the token and nothing else, see app/sponsor.py)
    def run_sponsor_refresh():
        from app import sponsor
        try:
            sponsor.refresh_if_due()
        except Exception:  # noqa: BLE001
            logger.exception("Sponsor token refresh failed")

    schedule.every(6).hours.do(run_sponsor_refresh)

    # Catch up on startup (the app may not have been running at the scheduled time)
    run_auto_archive()
    run_history_prune()
    run_recurring_action_items()
    threading.Thread(target=run_sponsor_refresh, daemon=True).start()  # an outside call: never hold up the start

    # Run initial log cleanup on startup
    logger.info("Running initial log cleanup on startup...")
    run_log_cleanup()
    
    # Run backup scheduler in background thread
    scheduler_thread = threading.Thread(target=scheduler_loop, daemon=True)
    scheduler_thread.start()
    
    return scheduler_thread


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize database on startup and start backup scheduler."""
    # Bublex was called Synaptik: move ~/.synaptik and ~/.config/synaptik once (switched by BUBLEX_MIGRATE_DIRS), before anything reads them.
    from app import branding
    logger.info("Folder migration: %s", branding.migrate_legacy_dirs())
    logger.info("Starting Bublex API")
    logger.info(f"Log files: {log_files}")
    init_db()
    # API keys of the AI providers move from agent_providers.json to the secret store (once, #144)
    try:
        from app.services import agent_providers
        moved = agent_providers.migrate_keys()
        if moved:
            logger.info("Moved %d AI provider key(s) to the secret store", moved)
    except Exception as exc:  # noqa: BLE001 - never stop the start for this; the keys stay usable in the file
        logger.warning("AI provider key migration failed (%s)", type(exc).__name__)
    # Open the vector store once (search by meaning is off with a logged reason when it cannot be opened, #114), then
    # re-queue notes whose vector indexing was interrupted or failed. Runs in the background.
    vector_store.start()
    # Login: the reset file, the helper token for scripts on this computer, the setup code in the log
    from app.services import auth_service
    auth_service.startup()
    # Container: backups must go to the mounted backup folder (a database from another computer may name a folder of that computer)
    from app import container
    container.pin_backup_dir()
    container.pin_ollama_url()

    # Start backup scheduler
    start_backup_scheduler()
    yield
    logger.info("Shutting down Bublex API")


# Initialize FastAPI app
API_DESCRIPTION = """
The REST API of your local Bublex. Everything the app does goes through it, so a script can do it too.

* Interactive docs: `/docs` (Swagger UI) and `/redoc`; the machine-readable description is `/openapi.json`.
* All data routes are under `/api`. Requests from `curl` or a script need no token; a browser page from
  another origin is refused (see the request guard).
* The MCP endpoint `/mcp` is a separate interface for AI assistants and needs its bearer token.
* When a login is required (Settings → Security, or a request from another computer) a script sends a token
  from Settings → Security as `Authorization: Bearer <token>`.
"""

OPENAPI_TAGS = [
    {"name": "accounts", "description": "Customer accounts, their team, contacts and clusters."},
    {"name": "notes", "description": "Notes of an account: create, edit, tags, people, search by account, lineage."},
    {"name": "action-items", "description": "Activities (follow-ups): status, owners, due dates and calendar flag."},
    {"name": "recurring-action-items", "description": "Templates that create activities daily, weekly, monthly or quarterly."},
    {"name": "opportunities", "description": "Opportunity links with pipeline stage, amount and outcome."},
    {"name": "persons", "description": "Internal people (the team) and their account assignments."},
    {"name": "customers", "description": "External customer contacts."},
    {"name": "roles", "description": "Job roles given to people."},
    {"name": "clusters", "description": "Groups of accounts."},
    {"name": "search", "description": "Keyword, semantic and hybrid search over notes."},
    {"name": "ai", "description": "AI helpers (summary, rewrite, titles) that run on the chosen model."},
    {"name": "agent", "description": "The assistant chat (My AI Bubbler) with its tools."},
    {"name": "mcp", "description": "The MCP endpoint for AI assistants and its status."},
    {"name": "review-deck", "description": "PowerPoint file for a customer review, made from one account (feature flag `review_deck`)."},
    {"name": "notebook", "description": "Notes and accounts to NotebookLM (feature flag `notebook_export`)."},
    {"name": "company-search", "description": "Search Confluence and SharePoint (feature flag `company_search`)."},
    {"name": "chat-capture", "description": "Slack and Teams chats as a note (feature flag `chat_capture`)."},
    {"name": "task-sync", "description": "Open activities as tasks in Todoist, Microsoft To Do or Apple Reminders (feature flag `task_sync`)."},
    {"name": "microsoft-signin", "description": "Microsoft sign-in of the connected tools, one per tool and behind the switch of that tool."},
    {"name": "shortcuts", "description": "New note, new activity and due today for Apple Shortcuts and Siri (feature flag `shortcuts`)."},
    {"name": "contacts-import", "description": "Customer contacts from vCards or the Contacts app of the Mac (feature flag `contacts_import`)."},
    {"name": "webhooks", "description": "Outgoing webhooks: URLs called when a note is created, an activity completed or an opportunity stage changes (feature flag `webhooks`)."},
    {"name": "admin", "description": "Feature flags, migrations, version and update check."},
    {"name": "backup-settings", "description": "Backups, schedule, restore and encryption."},
    {"name": "personal-sources", "description": "Read-only local folders (wiki, ledger, tasks) synced into accounts."},
    {"name": "linkedin", "description": "LinkedIn outreach contacts and drafts."},
]


app = FastAPI(
    title="Bublex API",
    description=API_DESCRIPTION,
    version="1.1.0",
    lifespan=lifespan,
    openapi_tags=OPENAPI_TAGS,
)

@app.exception_handler(AiUnavailableError)
async def ai_unavailable_handler(request, exc: AiUnavailableError):
    """The local AI (Ollama) cannot be reached, or AI is switched off (``AiDisabledError``, error ``ai_off``, issue
    #94): 503 with a stable code and a short reason, never the raw exception."""
    off = isinstance(exc, ai_status.AiDisabledError)
    message = ai_status.OFF_MESSAGE if off else ai_status.MESSAGE
    return JSONResponse(
        status_code=503,
        content={"error": ai_status.OFF_CODE if off else ai_status.ERROR_CODE, "detail": message, "message": message},
    )



@app.exception_handler(VectorStoreOffError)
async def vector_store_off_handler(request, exc: VectorStoreOffError):
    """Search by meaning is off (#114) and the route needs the vector store or an embedding (reindex, regenerate a
    note's vectors, the vector store pages): 409 with the reason (``vector_store_off``, ``vector_store_unavailable``),
    or 503 ``ai_off`` like every AI route while AI is switched off."""
    if exc.reason == vector_store.AI_OFF:
        message = ai_status.OFF_MESSAGE
        return JSONResponse(status_code=503, content={"error": ai_status.OFF_CODE, "detail": message, "message": message})
    return JSONResponse(status_code=409, content={"error": exc.reason, "detail": str(exc), "message": str(exc)})


def _tidy_openapi():
    """Give every operation without a summary the first line of its docstring (the generated name otherwise)."""
    if app.openapi_schema:
        return app.openapi_schema
    from fastapi.openapi.utils import get_openapi

    schema = get_openapi(title=app.title, version=app.version, description=app.description, routes=app.routes, tags=OPENAPI_TAGS)
    docs = {}
    for route in app.routes:
        endpoint = getattr(route, "endpoint", None)
        first = (endpoint.__doc__ or "").strip().splitlines()[0].strip().rstrip(".") if endpoint is not None and endpoint.__doc__ else ""
        if first and getattr(route, "path", None):
            for method in getattr(route, "methods", set()):
                docs[(method.lower(), route.path)] = first
    for path, ops in schema.get("paths", {}).items():
        for method, op in ops.items():
            first = docs.get((method, path))
            if first and isinstance(op, dict):
                op["summary"] = first[:100]
    app.openapi_schema = schema
    return schema


app.openapi = _tidy_openapi


@app.exception_handler(AiStopped)
async def ai_stopped_handler(request, exc: AiStopped):
    """The user stopped the AI call this request was waiting for: 499 with a stable code, nothing was saved."""
    from app.middleware.ai_scope import stopped_body

    return JSONResponse(status_code=ai_activity.STOPPED_STATUS, content=stopped_body())


@app.exception_handler(StoreUnreadable)
async def store_unreadable_handler(request, exc: StoreUnreadable):
    """The settings file of a connected tool is damaged: say so instead of starting from nothing."""
    return JSONResponse(status_code=500, content={"detail": str(exc)})


@app.exception_handler(NoteLimitReached)
async def note_limit_handler(request: Request, exc: NoteLimitReached):
    """A new note would exceed the free note limit (app/sponsor.py): 402 with a stable code, nothing was written."""
    return JSONResponse(status_code=402, content={"error": exc.code, "detail": str(exc), "count": exc.count, "limit": exc.limit})


@app.exception_handler(TextGenerationError)
async def text_generation_error_handler(request, exc: TextGenerationError):
    """A provider chosen for an AI feature failed: a readable 502, never a silent fallback to another provider."""
    return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.exception_handler(IntegrityError)
async def foreign_key_violation_handler(request: Request, exc: IntegrityError):
    """SQLite now enforces foreign keys: a write that references a missing record (or removes
    one that is still referenced) is a client conflict, not a server error."""
    if "FOREIGN KEY" not in str(exc.orig).upper():
        raise exc
    logger.warning("Foreign key violation on %s %s: %s", request.method, request.url.path, exc.orig)
    return JSONResponse(status_code=409, content={"detail": "A referenced record does not exist or is still in use."})


@app.exception_handler(OperationalError)
async def database_busy_handler(request: Request, exc: OperationalError):
    """A second writer waited the interactive busy timeout (5 s) for the SQLite write lock: answer at once with a
    503 the client can retry instead of hanging or returning a 500. See the comment in app/database.py."""
    message = str(exc.orig).lower()
    if "locked" not in message and "busy" not in message:
        raise exc
    logger.warning("Database busy on %s %s: %s", request.method, request.url.path, exc.orig)
    return JSONResponse(
        status_code=503,
        headers={"Retry-After": "2"},
        content={"detail": "Database busy, retry in a moment."},
    )


# AI scope: added first, so it is the innermost middleware, directly around the routes (see middleware/ai_scope.py)
from app.middleware.ai_scope import AiScopeMiddleware
app.add_middleware(AiScopeMiddleware)

# AI switched off (feature flag "ai", issue #94): AI routes answer 503 ai_off at once (middleware/ai_switch_guard.py)
from app.middleware.ai_switch_guard import AiSwitchGuardMiddleware
app.add_middleware(AiSwitchGuardMiddleware)


@app.middleware("http")
async def pause_during_restore(request: Request, call_next):
    """While the database file is being swapped (a few seconds) other requests wait with 503 instead of
    writing into the file that is about to be replaced. See services/restore_service.py."""
    from app.services import restore_service

    # Files of the web UI (single-port mode) never touch the database: a reload during a restore still gets the page.
    if (
        restore_service.is_restoring()
        and request.url.path not in ("/health", f"{API_V1_PREFIX}/backup-settings/restore/status", f"{API_V1_PREFIX}/setup/move")
        and not frontend_static.serves(request.url.path)
    ):
        return JSONResponse(
            status_code=503,
            headers={"Retry-After": "5"},
            content={"error": "database_paused", "detail": "The database is being restored or moved. Try again in a few seconds."},
        )
    return await call_next(request)


# What still answers while the chosen data folder is missing: the setup screen, the login and the health checks.
_WITHOUT_DATA_FOLDER = tuple(f"{API_V1_PREFIX}/{name}" for name in ("setup", "auth", "filesystem", "admin/version"))


@app.middleware("http")
async def wait_for_data_folder(request: Request, call_next):
    """The chosen data folder is not there (a drive that is not connected): refuse everything that would read or write
    the stand-in database, so no note ends up in the wrong place. See services/data_location.py."""
    from app import config

    path = request.url.path
    if (
        config.DATA_LOCATION_MISSING is not None
        and path.startswith((f"{API_V1_PREFIX}/", "/mcp"))
        and not any(path == p or path.startswith(p + "/") for p in _WITHOUT_DATA_FOLDER)
    ):
        message = f"The data folder {config.DATA_LOCATION_MISSING} was not found. Connect the drive or choose a folder in Bublex."
        return JSONResponse(status_code=503, content={"error": "data_folder_missing", "detail": message, "message": message})
    return await call_next(request)


# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "X-Search-Closest-Available", "X-Search-Mode", "X-Search-Reason"],
)

# Request logging middleware (must be after CORS)
# Enabled for comprehensive API request/response monitoring
from app.middleware.request_logger import RequestLoggerMiddleware
app.add_middleware(RequestLoggerMiddleware)

# Host / Origin / token / Content-Type checks (BL-001). Added last = outermost: runs before everything else.
from app.middleware.request_guard import RequestGuardMiddleware
app.add_middleware(RequestGuardMiddleware)

# Include routers
# Before accounts: /accounts/import must never be read as /accounts/{account_id}
app.include_router(account_export.router, prefix=API_V1_PREFIX, tags=["account-export"])
from app.api import share  # noqa: E402
app.include_router(share.router, prefix=API_V1_PREFIX, tags=["share"])
app.include_router(accounts.router, prefix=API_V1_PREFIX, tags=["accounts"])
from app.api import archive as archive_api  # noqa: E402
app.include_router(archive_api.router, prefix=API_V1_PREFIX, tags=["archive"])
from app.api import account_brief  # noqa: E402
app.include_router(account_brief.router, prefix=API_V1_PREFIX, tags=["accounts"])
from app.api import account_changes  # noqa: E402
app.include_router(account_changes.router, prefix=API_V1_PREFIX, tags=["accounts"])
from app.api import account_timeline  # noqa: E402
app.include_router(account_timeline.router, prefix=API_V1_PREFIX, tags=["accounts"])
app.include_router(notes.router, prefix=API_V1_PREFIX, tags=["notes"])
app.include_router(persons.router, prefix=API_V1_PREFIX, tags=["persons"])
app.include_router(customers.router, prefix=API_V1_PREFIX, tags=["customers"])
app.include_router(ai.router, prefix=API_V1_PREFIX, tags=["ai"])
app.include_router(agent.router, prefix=API_V1_PREFIX, tags=["agent"])
app.include_router(import_api.router, prefix=API_V1_PREFIX, tags=["import"])
app.include_router(user_preferences.router, prefix=API_V1_PREFIX, tags=["user-preferences"])
app.include_router(action_items.router, prefix=API_V1_PREFIX, tags=["action-items"])
app.include_router(recurring_action_items.router, prefix=API_V1_PREFIX, tags=["recurring-action-items"])
app.include_router(search.router, prefix=API_V1_PREFIX, tags=["search"])
app.include_router(images.router, tags=["images"])  # No prefix, uses /api/images from router
app.include_router(ai_settings.router, prefix=API_V1_PREFIX, tags=["ai-settings"])
app.include_router(clusters.router, prefix=API_V1_PREFIX, tags=["clusters"])
app.include_router(roles.router, prefix=API_V1_PREFIX, tags=["roles"])
app.include_router(product_highlights.router, prefix=API_V1_PREFIX, tags=["product-highlights"])
app.include_router(debug.router, prefix=API_V1_PREFIX, tags=["debug"])
app.include_router(database.router, tags=["database"])  # No prefix, uses /api/database from router
app.include_router(statistics.router, prefix=API_V1_PREFIX, tags=["statistics"])
app.include_router(backup_settings.router, prefix=API_V1_PREFIX, tags=["backup-settings"])
app.include_router(activity_settings.router, prefix=API_V1_PREFIX, tags=["activity-settings"])
app.include_router(email_capture.router, prefix=API_V1_PREFIX, tags=["email-capture"])
app.include_router(calendar.router, prefix=API_V1_PREFIX, tags=["calendar"])
app.include_router(starter.router, prefix=API_V1_PREFIX, tags=["starter"])
app.include_router(setup.router, prefix=API_V1_PREFIX, tags=["setup"])
app.include_router(voice.router, prefix=API_V1_PREFIX, tags=["voice"])
app.include_router(filesystem.router, prefix=API_V1_PREFIX, tags=["filesystem"])
app.include_router(manager_report.router, prefix=API_V1_PREFIX, tags=["manager-report"])
app.include_router(opportunities.router, prefix=API_V1_PREFIX, tags=["opportunities"])
app.include_router(note_links.router, prefix=API_V1_PREFIX, tags=["note-links"])
app.include_router(note_templates.router, prefix=API_V1_PREFIX, tags=["note-templates"])
app.include_router(saved_views.router, prefix=API_V1_PREFIX, tags=["saved-views"])
app.include_router(notifications.router, prefix=API_V1_PREFIX, tags=["notifications"])
app.include_router(user_activity.router, prefix=API_V1_PREFIX, tags=["user-activity"])
app.include_router(note_versions.router, prefix=API_V1_PREFIX, tags=["note-versions"])
app.include_router(mcp.router, tags=["mcp"])
app.include_router(mcp.status_router, prefix=API_V1_PREFIX, tags=["mcp"])
app.include_router(mcp_settings.router, prefix=API_V1_PREFIX, tags=["mcp-settings"])
app.include_router(admin.router, prefix=API_V1_PREFIX, tags=["admin"])
from app.api import auth as auth_api  # noqa: E402
app.include_router(auth_api.router, prefix=API_V1_PREFIX, tags=["auth"])
app.include_router(prompts.router, prefix=API_V1_PREFIX, tags=["prompts"])
app.include_router(index_health.router, prefix=API_V1_PREFIX, tags=["index-health"])
app.include_router(duplicates.router, prefix=API_V1_PREFIX, tags=["duplicates"])
app.include_router(personal_sources.router, prefix=API_V1_PREFIX, tags=["personal-sources"])
app.include_router(linkedin.router, prefix=API_V1_PREFIX, tags=["linkedin"])
app.include_router(webhooks.router, prefix=API_V1_PREFIX, tags=["webhooks"])
from app.api import review_deck as review_deck_api  # noqa: E402
app.include_router(review_deck_api.router, prefix=API_V1_PREFIX, tags=["review-deck"])
from app.api import contacts_import as contacts_import_api  # noqa: E402
app.include_router(contacts_import_api.router, prefix=API_V1_PREFIX, tags=["contacts-import"])
from app.api import shortcuts as shortcuts_api  # noqa: E402
app.include_router(shortcuts_api.router, prefix=API_V1_PREFIX, tags=["shortcuts"])
from app.api import microsoft_signin as microsoft_signin_api, task_sync as task_sync_api  # noqa: E402
app.include_router(microsoft_signin_api.router, prefix=API_V1_PREFIX, tags=["microsoft-signin"])
app.include_router(task_sync_api.router, prefix=API_V1_PREFIX, tags=["task-sync"])
from app.api import chat_capture as chat_capture_api  # noqa: E402
app.include_router(chat_capture_api.router, prefix=API_V1_PREFIX, tags=["chat-capture"])
from app.api import company_search as company_search_api  # noqa: E402
app.include_router(company_search_api.router, prefix=API_V1_PREFIX, tags=["company-search"])
from app.api import notebook_export as notebook_export_api  # noqa: E402
app.include_router(notebook_export_api.router, prefix=API_V1_PREFIX, tags=["notebook"])
app.include_router(cleanup.router, prefix=API_V1_PREFIX, tags=["cleanup"])
app.include_router(attachment_storage.router, tags=["attachment-storage"])  # prefix /api/attachment-storage is on the router
from app.api import merge as merge_api, data_export as data_export_api  # noqa: E402
app.include_router(merge_api.router, prefix=API_V1_PREFIX, tags=["merge"])
app.include_router(data_export_api.router, prefix=API_V1_PREFIX, tags=["data-export"])
from app.api import week_review  # noqa: E402
from app.api import history  # noqa: E402
app.include_router(week_review.router, prefix=API_V1_PREFIX, tags=["week-review"])
app.include_router(history.router, prefix=API_V1_PREFIX, tags=["history"])
from app.api import product_heatmap  # noqa: E402
app.include_router(product_heatmap.router, prefix=API_V1_PREFIX, tags=["statistics"])
from app.api import statistics_insights  # noqa: E402
app.include_router(statistics_insights.router, prefix=API_V1_PREFIX, tags=["statistics"])
from app.api import goals as goals_api  # noqa: E402
from app.api import sponsor as sponsor_api  # noqa: E402

app.include_router(goals_api.router, prefix=API_V1_PREFIX, tags=["goals"])
app.include_router(sponsor_api.router, prefix=API_V1_PREFIX, tags=["sponsor"])


@app.get("/")
async def root():
    """Root endpoint: the web UI in single-port mode (see app/frontend_static.py), else a short API message."""
    page = frontend_static.index_response()
    if page is not None:
        return page
    return {"message": "Bublex API", "version": "1.1.0"}


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "healthy"}


# Single-port mode (BUBLEX_SERVE_FRONTEND=1): the built web UI is served by this process. Registered last,
# after every API route; off by default.
frontend_static.install(app)
