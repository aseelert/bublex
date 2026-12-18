"""
Admin API
=========

    GET  /api/admin/features              Feature registry with effective state; each switch also says which MCP tools it decides:
                                          mcp_tools, mcp_tokens (about, characters / 4) and mcp_tools_offered (offered right now)
    PUT  /api/admin/features/{key}        Enable/disable a feature
    GET  /api/admin/migrations            Migration history + expected-vs-applied audit + pre_migration_backup (status ok|unverified|failed|skipped, path, error)
    POST /api/admin/migrations/run        Retry pending/failed migrations
    GET  /api/admin/doctor                One read-only health check: versions (Python, Node, Ollama + models), disk space, database integrity,
                                          migrations (incl. the backup taken before the last run), search index vs database, backup age. Shape:
                                          {overall: ok|warning|error, checks: [{id, label, status, detail}], generated_at}
    GET  /api/admin/version               Backend version + git metadata
    GET  /api/admin/update-check          Cached result of the update check (status disabled while the flag ``update_check`` is off)
    POST /api/admin/update-check          Check now: git fetch origin main and compare with the running commit (403 while the flag is off)
    GET  /api/admin/update/plan           Update-now preflight (#136): install method, blockers, target commit, dependency files, backup location. Changes nothing.
    POST /api/admin/update/apply          Body {"confirm": true}: back up SQLite + Milvus, git pull --ff-only, setup if needed, restart. 202 {job_id}; 400 without confirm;
                                          403 while the flag ``update_apply`` (or ``update_check``) is off; 409 while an update runs; 422 with the blockers
    GET  /api/admin/storage               Where the data lives and whether it can be used: data folder (and its source),
                                          database file (size, readable/writable, migration state, note/account counts),
                                          search index file (Milvus Lite), backup folder (writable, last backup), code folder
    POST /api/admin/storage/reveal        Body {"target": "data_folder|database|search_index|backups|code_folder"}: show it in
                                          Finder (macOS only, only these known paths). 400 for anything else
    GET  /api/admin/update/status         Progress of the update: state idle|running|restarting|done|failed, steps, backup files, before/after counts (survives the restart)
                                          steps preflight, backup, pull, setup, restart_backend, restart_frontend, verify, each with
                                          state, detail, started_at, finished_at, elapsed_s, timeout_s, last_output (heartbeat);
                                          target_commit, failed_step, helper_pid. A step past its time limit or a dead helper reads as failed
    GET  /api/admin/search/status         FTS5 + Milvus index state (incl. legacy L2 collection)
    POST /api/admin/search/rebuild-fts    Re-index all notes into the FTS5 table
    POST /api/admin/search/rebuild-vectors  Fill the cosine Milvus collection (copy legacy / re-embed as background job)
    GET  /api/admin/search/rebuild-vectors/status  Progress of the re-embed job
"""
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import features
from app.database import engine, get_db
from app.migrations import migration_status, run_migrations
from app.version import version_info

router = APIRouter()


class FeatureUpdate(BaseModel):
    enabled: bool


def _features_with_mcp(db: Session):
    """The feature list, each switch with the MCP tools it decides: mcp_tools, mcp_tokens (about, characters / 4) and
    mcp_tools_offered (how many of them assistants get right now). Switches without tools carry zeros."""
    from app.api import mcp_features

    costs = mcp_features.switch_costs(db)
    none = {"mcp_tools": 0, "mcp_tokens": 0, "mcp_tools_offered": 0}
    return [{**f, **costs.get(f["key"], none)} for f in features.list_features(db)]


@router.get("/admin/features")
def get_features(db: Session = Depends(get_db)):
    return _features_with_mcp(db)


@router.put("/admin/features/{key}")
def update_feature(key: str, update: FeatureUpdate, db: Session = Depends(get_db)):
    if features.get_feature(key) is None:
        raise HTTPException(status_code=404, detail=f"Unknown feature: {key}")
    try:
        features.set_enabled(db, key, update.enabled)
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"Feature flags are unavailable until migrations are applied: {exc}")
    return next(f for f in _features_with_mcp(db) if f["key"] == key)


@router.get("/admin/migrations")
def get_migrations():
    return migration_status(engine)


@router.post("/admin/migrations/run")
def retry_migrations():
    result = run_migrations(engine)
    return {"result": result, "status": migration_status(engine)}


class RevealRequest(BaseModel):
    target: str


@router.get("/admin/storage")
def get_storage(db: Session = Depends(get_db)):
    """Read-only: the data folder, database, search index and backup folder this backend uses, and whether each is usable."""
    from app.services import storage_info

    return storage_info.storage_info(db)


@router.post("/admin/storage/reveal")
def reveal_storage(request: RevealRequest, db: Session = Depends(get_db)):
    """Open one of the known data locations in Finder. Never an arbitrary path; not available through MCP."""
    from app.services import storage_info

    try:
        return {"revealed": storage_info.reveal(db, request.target)}
    except storage_info.RevealError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/admin/doctor")
def get_doctor(db: Session = Depends(get_db)):
    """Diagnostics of this installation (read-only; contacts only the configured local Ollama). Same result as ``./scripts/bublex.sh doctor``."""
    from app.services import doctor

    return doctor.run_doctor(db)


@router.get("/admin/version")
def get_version():
    return version_info()


@router.get("/admin/update-check")
def get_update_check(db: Session = Depends(get_db)):
    """Is the running version behind origin/main? Cached; the flag is off by default (status ``disabled``)."""
    from app.services import update_check

    return update_check.status_for(db)


@router.post("/admin/update-check")
def run_update_check(db: Session = Depends(get_db)):
    """Check now. Contacts the git remote, so it needs the feature flag ``update_check``. Changes no file in the working tree."""
    from app.services import update_check

    if not features.is_enabled(db, "update_check"):
        raise HTTPException(status_code=403, detail="The update check is switched off (Settings → Admin → Features → Update check).")
    return update_check.status_for(db, refresh=True)


class UpdateApplyRequest(BaseModel):
    confirm: bool = False


@router.get("/admin/update/plan")
def get_update_plan():
    """What "Update now" would do and whether it can run. Reads git state only; the backup location is part of the answer."""
    from app.services import update_apply

    return update_apply.build_plan()


@router.post("/admin/update/apply", status_code=202)
def apply_update(body: UpdateApplyRequest, db: Session = Depends(get_db)):
    """Start the update in the background: SQLite + Milvus backup first, then ``git pull --ff-only``, setup if needed, restart. Never exposed through MCP."""
    from app.services import update_apply

    if not update_apply.apply_enabled(db):
        raise HTTPException(status_code=403, detail="Update now is switched off (Settings → Admin → Features → Update now; it needs the Update check too).")
    if not body.confirm:
        raise HTTPException(status_code=400, detail='Send {"confirm": true} to start the update.')
    if update_apply.is_running():
        raise HTTPException(status_code=409, detail="An update is already running.")
    try:
        job_id = update_apply.start_job()
    except update_apply.UpdateBlocked as exc:
        raise HTTPException(status_code=422, detail={"message": "The update cannot run.", "blockers": exc.blockers})
    return {"job_id": job_id}


@router.get("/admin/update/status")
def get_update_status():
    """State of the last or running update; read from a file next to the backup, so it stays readable across the restart."""
    from app.services import update_apply

    return update_apply.read_status()


@router.get("/admin/search/status")
def search_status(db: Session = Depends(get_db)):
    """State of the keyword (FTS5) and vector (Milvus) indexes, including a leftover legacy L2 collection."""
    from app.services import reindex_job
    from app.services.fts_service import fts_status
    from app.services.milvus_service import MilvusService

    return {
        "fts": fts_status(db),
        "vector": MilvusService().vector_status(),
        "reembed_job": reindex_job.get_status(),
    }


@router.post("/admin/search/rebuild-fts")
def rebuild_search_fts(db: Session = Depends(get_db)):
    """Re-index every note into the FTS5 table (repairs drift; normally the triggers keep it current)."""
    from app.services.fts_service import ensure_fts, rebuild_fts

    if not ensure_fts(db):
        raise HTTPException(status_code=409, detail="FTS5 with the trigram tokenizer is not available in this SQLite build")
    indexed = rebuild_fts(db)
    db.commit()
    return {"indexed_notes": indexed}


@router.post("/admin/search/rebuild-vectors")
def rebuild_search_vectors(
    response: Response,
    mode: str = Query("copy", pattern="^(copy|reembed)$", description="copy = carry the legacy collection over (no Ollama needed); reembed = regenerate every note's embeddings in a background job"),
    drop_legacy: bool = Query(False, description="Drop the legacy L2 collection after a successful copy"),
):
    """
    Populate the cosine (v2) Milvus collection.

    ``copy`` (default) copies the chunks of the legacy L2 collection, re-normalizing the vectors; notes
    already present in v2 are skipped, so it is safe to repeat. ``reembed`` regenerates the embeddings of
    all notes through Ollama and replaces their chunks (use it when the embedding model changed). It runs as
    a background job (HTTP 202; poll ``GET /api/admin/search/rebuild-vectors/status``), first deleting the
    chunks of notes that no longer exist, and answers 409 while another job is running.
    """
    from app.services import reindex_job, vector_store
    from app.services.milvus_service import MilvusService
    from app.services.ai_switch import require_ai

    if mode == "reembed":
        require_ai()  # AI off: 503 ai_off, as before
    vector_store.require()  # search by meaning off (#114): 409 vector_store_off / vector_store_unavailable
    if mode == "copy":
        milvus = MilvusService()
        try:
            return {"mode": mode, **milvus.copy_legacy(drop_legacy=drop_legacy), "vector": milvus.vector_status()}
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc))

    from app.services.ai_switch import require_ai

    require_ai()  # re-embedding sends every note to the model: refused while AI is switched off (503 ai_off)
    try:
        job = reindex_job.start_reembed()
    except reindex_job.JobAlreadyRunning as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    response.status_code = 202
    return job


@router.get("/admin/search/rebuild-vectors/status")
def rebuild_search_vectors_status():
    """Progress of the re-embed job: status idle/running/completed/failed, total/processed/succeeded/failed, stale chunks removed."""
    from app.services import reindex_job

    return reindex_job.get_status()
