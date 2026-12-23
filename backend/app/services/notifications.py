"""Notifications feed behind the Today page and the bell (BL-009, BL-033).

Nothing is stored except what the user did with a notification: ``build_feed`` computes the
notifications from the live data on every call and joins them with the ``notification_states``
table (dismissed / snoozed keys).

Personal accounts: their activity rows are listed with ``is_personal: true`` (the UI masks title and account); they get
no account_stale, opportunity_stale or index-failure rows and are not counted in new_notes.

Kinds (``kind``) and when they appear:

    activity_overdue      open / in-progress, not archived, due date before today          (error)
    activity_due_today    ... due today                                                     (warning)
    activity_due_soon     ... due within ``due_soon_days`` days after today                 (info)
    account_stale         newest (non-archived) note of the account is older than
                          ``stale_account_days``; the default "General Activities" account and
                          accounts without notes are skipped                                (warning)
    opportunity_stale     open pipeline entry (has a stage, not closed, not archived) not
                          checked for more than ``stale_opportunity_days`` days or never    (warning)
    index_failed          note whose search-index job failed (at most 20 are listed)       (error)
    index_pending         notes are pending but the indexing worker has nothing queued     (warning)
                          (neither index row while search by meaning is off, #114)
    backup_stale          the newest backup is older than 2 days (or none exists), the backup folder is on the same
                          disk as the database, or the backup before the last migration failed        (warning)
    update_available      the update check (feature flag ``update_check``) found newer commits
                          on origin/main, or a pulled update that needs a restart            (info)
    auto_archived         the auto-archive job archived activities today                    (info)
    new_notes             notes created in the last 24 hours (only with include_new_notes) (info)

Keys are stable and carry the state that made the notification true, so a dismissed
notification only returns when the data genuinely changes:

    activity:{id}:overdue:{due_date}   activity:{id}:due_today:{due_date}   activity:{id}:due_soon:{due_date}
    account:{id}:stale:{date of the newest note}
    opportunity:{id}:stale:{last_checked | never}
    note:{id}:index_failed             index:pending:{today}
    backup:stale:{date of the newest backup | never}   backup:same_disk:v1   backup:premigration:{timestamp}
    update:{origin/main short sha}     (or update:restart:{disk sha}: a dismissed notice returns only for a newer commit)
    auto_archive:{today}               notes:new:{today}

Sensitive notes: only the title (index_failed rows) and dates are used; content and the error text
are never put into a notification.

Everything takes ``today`` / ``now`` (naive UTC) so tests can use a fake clock.
"""
import logging
import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional, Sequence

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.activity_settings import (
    DUE_SOON_DEFAULT_DAYS,
    STALE_ACCOUNT_DEFAULT_DAYS,
    STALE_OPPORTUNITY_DEFAULT_DAYS,
)
from app.models.note import Note as NoteModel
from app.models.notification_state import NotificationState
from app.models.opportunity import Opportunity as OpportunityModel
from app.services.action_item_status import utcnow
from app.services.note_redaction import visible_text
from app.services.archive_filter import exclude_personal_accounts

logger = logging.getLogger(__name__)

KINDS = (
    "activity_overdue",
    "activity_due_today",
    "activity_due_soon",
    "account_stale",
    "opportunity_stale",
    "index_failed",
    "index_pending",
    "backup_stale",
    "update_available",
    "auto_archived",
    "new_notes",
)
SEVERITIES = ("error", "warning", "info")
STATUSES = ("active", "snoozed", "dismissed", "all")
_SEVERITY_ORDER = {"error": 0, "warning": 1, "info": 2}
_KIND_ORDER = {kind: index for index, kind in enumerate(KINDS)}

PRUNE_AFTER_DAYS = 90
MAX_KEYS = 500
MAX_SNOOZE_DAYS = 3650  # "until I undo" in the UI is the longest snooze, ten years
UNTIL_UNDO_DAYS = MAX_SNOOZE_DAYS
DEFAULT_LIMIT = 500
MAX_LIMIT = 1000
MAX_INDEX_ROWS = 20
_KEY_RE = re.compile(r"^[A-Za-z0-9_]+(:[A-Za-z0-9_.\-]+){1,5}$")
_NEVER = 10 ** 6  # sort weight of "never checked"


# --------------------------------------------------------------------------- thresholds


def get_thresholds(db: Session) -> Dict[str, int]:
    """stale_account_days / stale_opportunity_days / due_soon_days (Settings → Activities), defaults when unset."""
    from app.services import auto_archive

    settings = auto_archive.get_settings(db, create=False)
    return {
        "stale_account_days": settings.stale_account_days or STALE_ACCOUNT_DEFAULT_DAYS,
        "stale_opportunity_days": settings.stale_opportunity_days or STALE_OPPORTUNITY_DEFAULT_DAYS,
        "due_soon_days": settings.due_soon_days or DUE_SOON_DEFAULT_DAYS,
    }


# --------------------------------------------------------------------------- candidates


def _plural(count: int, word: str) -> str:
    if count != 1:
        word = f"{word[:-1]}ies" if word[-1] == "y" and word[-2] not in "aeiou" else f"{word}s"
    return f"{count} {word}"


def _row(
    key: str,
    kind: str,
    severity: str,
    title: str,
    subtitle: str,
    entity_type: str,
    entity_id: Optional[int],
    timestamp: str,
    *,
    account_id: Optional[int] = None,
    account_name: Optional[str] = None,
    days: Optional[int] = None,
    on: Optional[str] = None,
    sort: float = 0,
    can_complete: bool = False,
    is_personal: bool = False,
) -> Dict[str, Any]:
    return {
        "key": key,
        "kind": kind,
        "severity": severity,
        "title": title,
        "subtitle": subtitle,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "account_id": account_id,
        "account_name": account_name,
        "timestamp": timestamp,
        "date": on,
        "days": days,
        "can_complete": can_complete,
        "is_personal": is_personal,  # the frontend masks title and account of a personal account's row
        "_sort": sort,
    }


def _activity_candidates(db: Session, today: date, due_soon_days: int) -> List[Dict[str, Any]]:
    rows = (
        db.query(ActionItem.id, ActionItem.title, ActionItem.due_date, ActionItem.account_id, AccountModel.name, AccountModel.is_personal)
        .join(AccountModel, AccountModel.id == ActionItem.account_id)
        .filter(
            AccountModel.archived_at.is_(None),  # archived accounts stay out of the digest
            ActionItem.is_archived.is_(False),
            ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]),
            ActionItem.due_date.isnot(None),
            ActionItem.due_date <= today + timedelta(days=due_soon_days),
        )
        .all()
    )
    out = []
    for item_id, title, due, account_id, account_name, personal in rows:
        days = (due - today).days
        if days < 0:
            kind, severity, when = "activity_overdue", "error", f"overdue by {_plural(-days, 'day')}"
        elif days == 0:
            kind, severity, when = "activity_due_today", "warning", "due today"
        else:
            kind, severity, when = "activity_due_soon", "info", f"due in {_plural(days, 'day')}"
        short = kind.removeprefix("activity_")
        out.append(
            _row(
                f"activity:{item_id}:{short}:{due.isoformat()}", kind, severity, title, f"{account_name} · {when}",
                "activity", item_id, f"{due.isoformat()}T00:00:00",
                account_id=account_id, account_name=account_name, days=days, on=due.isoformat(), sort=days, can_complete=True, is_personal=bool(personal),
            )
        )
    return out


def _account_candidates(db: Session, today: date, stale_days: int) -> List[Dict[str, Any]]:
    """Quiet accounts. Same rule as the account health score: the newest non-archived note by meeting date
    (else creation date), the account's own cadence instead of ``stale_days`` when set, nothing while snoozed."""
    from app.services.account_health import ACTIVITY_LABELS, effective_stale_days, manual_for_accounts, newest_note_ages
    from app.services.default_account import default_account_id

    skip_id = default_account_id(db)
    # personal accounts get no quiet-account warning
    names = dict(db.query(AccountModel.id, AccountModel.name).filter(AccountModel.archived_at.is_(None), AccountModel.is_personal.is_(False)).all())
    ages = newest_note_ages(db, None, today)
    manual = manual_for_accounts(db)
    out = []
    for account_id, info in ages.items():
        if account_id == skip_id or account_id not in names:
            continue
        settings = manual.get(account_id)
        if settings is not None and settings.snoozed(today):
            continue
        if info["days"] <= effective_stale_days(settings.cadence_days if settings else None, stale_days):
            continue
        name, last, days = names[account_id], info["date"], info["days"]
        out.append(
            _row(
                f"account:{account_id}:stale:{last.isoformat()}", "account_stale", "warning", name,
                f"No activity for {_plural(days, 'day')} (last: {ACTIVITY_LABELS.get(info.get('kind'), 'note')} {last.strftime('%d.%m.%Y')})",
                "account", account_id, f"{last.isoformat()}T00:00:00",
                account_id=account_id, account_name=name, days=days, on=last.isoformat(), sort=-days,
            )
        )
    return out


def _opportunity_candidates(db: Session, today: date, stale_days: int) -> List[Dict[str, Any]]:
    from app.api.opportunities import is_stale

    rows = (
        db.query(OpportunityModel, AccountModel.name)
        .join(AccountModel, AccountModel.id == OpportunityModel.account_id)
        .filter(
            AccountModel.archived_at.is_(None),
            AccountModel.is_personal.is_(False),  # no stale-deal warning for a personal account
            OpportunityModel.archived.is_(False),
            OpportunityModel.stage.isnot(None),
            OpportunityModel.stage != "closed",
        )
        .all()
    )
    out = []
    for opp, account_name in rows:
        checked = opp.last_checked
        if not is_stale({"last_checked": checked.isoformat() if checked else None}, stale_days):
            continue
        if checked:
            days: Optional[int] = (today - checked).days
            when = f"Not checked for {_plural(days, 'day')} (last on {checked.isoformat()})"
            stamp = f"{checked.isoformat()}T00:00:00"
            sort = -days
        else:
            days, when, stamp, sort = None, "Never checked", (opp.created_at or utcnow()).strftime("%Y-%m-%dT%H:%M:%S"), -_NEVER
        amount = f" · {opp.currency or 'EUR'} {opp.amount:,.0f}" if opp.amount is not None else ""
        out.append(
            _row(
                f"opportunity:{opp.id}:stale:{checked.isoformat() if checked else 'never'}", "opportunity_stale", "warning",
                opp.title, f"{account_name} · {opp.stage}{amount} · {when}",
                "opportunity", opp.id, stamp,
                account_id=opp.account_id, account_name=account_name, days=days, on=checked.isoformat() if checked else None, sort=sort,
            )
        )
    return out


def _index_candidates(db: Session, today: date) -> List[Dict[str, Any]]:
    from app.services import vector_store
    from app.services.embedding_queue import FAILED, PENDING, embedding_queue

    if not vector_store.enabled():  # search by meaning off (#114): no index is kept, so nothing waits or failed
        return []
    out = []
    failed = (
        db.query(NoteModel.id, NoteModel.title, NoteModel.is_sensitive, NoteModel.embedding_error, NoteModel.account_id, AccountModel.name)
        .join(AccountModel, AccountModel.id == NoteModel.account_id)
        .filter(NoteModel.embedding_status == FAILED, AccountModel.archived_at.is_(None), AccountModel.is_personal.is_(False))
        .order_by(NoteModel.id.desc())
        .limit(MAX_INDEX_ROWS)
        .all()
    )
    for note_id, title, sensitive, error, account_id, account_name in failed:
        # the error text can quote note content, so a sensitive note shows its title only
        detail = f" · {error.strip().splitlines()[0][:120]}" if visible_text(sensitive, error and error.strip()) else ""
        out.append(
            _row(
                f"note:{note_id}:index_failed", "index_failed", "error", title or f"Note {note_id}",
                f"{account_name} · Not searchable: the search index failed{detail}",
                "note", note_id, utcnow().strftime("%Y-%m-%dT%H:%M:%S"),
                account_id=account_id, account_name=account_name, sort=-note_id,
            )
        )
    pending = db.query(func.count(NoteModel.id)).filter(NoteModel.embedding_status == PENDING).scalar() or 0
    if pending:
        worker = embedding_queue.stats()
        busy = worker["queued"] + worker["retrying"] + (1 if worker["active_note_id"] is not None else 0)
        if busy == 0:
            out.append(
                _row(
                    f"index:pending:{today.isoformat()}", "index_pending", "warning",
                    f"{_plural(pending, 'note')} waiting for the search index",
                    "Nothing is being indexed right now. Open Settings → AI / Ollama → Search index and re-index.",
                    "index", None, utcnow().strftime("%Y-%m-%dT%H:%M:%S"), days=pending,
                )
            )
    return out


def _backup_candidates(db: Session, now: datetime) -> List[Dict[str, Any]]:
    """Backup health as warnings: stale or missing backup, backups on the data disk, failed pre-migration backup."""
    from app.services.backup_health import backup_health

    try:
        health = backup_health(db, now=now)
    except Exception as exc:  # noqa: BLE001 - a broken folder must not break the digest
        logger.warning("Backup health check skipped: %s", exc)
        return []
    stamp = now.strftime("%Y-%m-%dT%H:%M:%S")
    return [
        _row(p["key"], "backup_stale", "warning", p["title"], p["subtitle"], "backup", None, health["last_backup_at"] or stamp,
             days=health["age_days"] if p["id"] == "stale" else None)
        for p in health["problems"]
    ]


def _update_candidates(db: Session, now: datetime) -> List[Dict[str, Any]]:
    """One notice when the (cached) update check says newer commits exist; never touches the network."""
    from app.features import is_enabled
    from app.services import update_check

    if not is_enabled(db, "update_check"):
        return []
    update_check.refresh_in_background()
    status = update_check.get_cached()
    stamp = (status.get("checked_at") or now.strftime("%Y-%m-%dT%H:%M:%S")).rstrip("Z")
    if status["status"] == "behind" and status.get("latest_version"):  # Homebrew or container install: a newer release
        return [
            _row(
                f"update:{status['remote_commit']}", "update_available", "info",
                f"Bublex {status['latest_version']} is available",
                (f"You run {status.get('running_version')}. Update the container: {(status.get('commands') or ['docker compose pull && docker compose up -d'])[0]}"
                 if status.get("install_method") == "docker"
                 else f"You run {status.get('running_version')}. Update in a terminal: bublex stop, bublex upgrade, bublex start."),
                "update", None, stamp,
            )
        ]
    if status["status"] == "behind":
        count = status["behind_count"]
        return [
            _row(
                f"update:{status['remote_commit']}", "update_available", "info",
                f"Update available: {_plural(count, 'new change')} on main",
                f"Running {status['running_commit']}, latest {status['remote_commit']}. Settings → Admin shows what changed and the steps.",
                "update", None, stamp, days=count,
            )
        ]
    if status["status"] == "restart_needed":
        return [
            _row(
                f"update:restart:{status['running_commit']}", "update_available", "info",
                "Restart to apply the update",
                status.get("message") or "The folder was updated but the backend still runs the old version.",
                "update", None, stamp,
            )
        ]
    return []


def _auto_archive_candidates(db: Session, now: datetime, today: date) -> List[Dict[str, Any]]:
    from app.services import auto_archive

    settings = auto_archive.get_settings(db, create=False)
    ran = settings.last_auto_archive_at
    count = settings.last_auto_archive_count or 0
    if not ran or count <= 0 or ran.date() != now.date():
        return []
    return [
        _row(
            f"auto_archive:{today.isoformat()}", "auto_archived", "info",
            f"{_plural(count, 'completed activity')} archived automatically",
            "Hidden from the lists. Settings → Activities lists them and can restore them.",
            "activities", None, ran.strftime("%Y-%m-%dT%H:%M:%S"), days=count,
        )
    ]


def _new_notes_candidates(db: Session, now: datetime, today: date) -> List[Dict[str, Any]]:
    since = now - timedelta(hours=24)
    count = (
        exclude_personal_accounts(db.query(func.count(NoteModel.id)), NoteModel.account_id)
        .filter(NoteModel.is_archived.is_(False), NoteModel.created_at >= since)
        .scalar()
        or 0
    )
    if not count:
        return []
    return [
        _row(
            f"notes:new:{today.isoformat()}", "new_notes", "info", f"{_plural(count, 'new note')} in the last 24 hours",
            "Open the account list to read them.", "notes", None, now.strftime("%Y-%m-%dT%H:%M:%S"), days=count,
        )
    ]


def compute_candidates(
    db: Session,
    *,
    today: Optional[date] = None,
    now: Optional[datetime] = None,
    include_new_notes: bool = False,
    thresholds: Optional[Dict[str, int]] = None,
) -> List[Dict[str, Any]]:
    """Every notification that is true right now, before dismissals, filters and limits."""
    now = now or utcnow()
    today = today or date.today()
    limits = thresholds or get_thresholds(db)
    rows: List[Dict[str, Any]] = []
    rows += _activity_candidates(db, today, limits["due_soon_days"])
    rows += _account_candidates(db, today, limits["stale_account_days"])
    rows += _opportunity_candidates(db, today, limits["stale_opportunity_days"])
    rows += _index_candidates(db, today)
    rows += _backup_candidates(db, now)
    rows += _update_candidates(db, now)
    rows += _auto_archive_candidates(db, now, today)
    if include_new_notes:
        rows += _new_notes_candidates(db, now, today)
    rows.sort(key=lambda r: (_SEVERITY_ORDER[r["severity"]], _KIND_ORDER[r["kind"]], r["_sort"], r["key"]))
    return rows


# --------------------------------------------------------------------------- state


def _state_of(row: Optional[NotificationState], now: datetime) -> str:
    if row is None:
        return "active"
    if row.snooze_until is None:
        return "dismissed"
    return "snoozed" if row.snooze_until > now else "active"


def prune_old_states(db: Session, now: Optional[datetime] = None) -> int:
    """Delete dismissals / snoozes older than 90 days (the notification returns if it is still true).

    It is called on every read of the feed, so it looks first and only writes when there is something to delete:
    in SQLite a DELETE takes the write lock even when it matches no row, and without a commit that lock stayed with
    the session for the rest of the request (every read of the Today digest blocked all other writers meanwhile).
    """
    cutoff = (now or utcnow()) - timedelta(days=PRUNE_AFTER_DAYS)
    stale = db.query(NotificationState.key).filter(NotificationState.dismissed_at < cutoff).first()
    if stale is None:
        return 0
    removed = db.query(NotificationState).filter(NotificationState.dismissed_at < cutoff).delete(synchronize_session=False)
    db.commit()
    logger.info(f"Notifications: pruned {removed} dismissals older than {PRUNE_AFTER_DAYS} days")
    return removed


def clean_list(values: Optional[Iterable[str]], allowed: Sequence[str], name: str) -> Optional[List[str]]:
    """Comma separated string or list -> validated list (ValueError on an unknown value); None when empty."""
    if values is None:
        return None
    if isinstance(values, str):
        values = values.split(",")
    cleaned = [v.strip() for v in values if v and v.strip()]
    unknown = [v for v in cleaned if v not in allowed]
    if unknown:
        raise ValueError(f"Unknown {name}: {unknown}. Allowed: {', '.join(allowed)}")
    return cleaned or None


def clean_keys(keys: Optional[Iterable[str]]) -> List[str]:
    """Validated, de-duplicated notification keys (ValueError when empty, too many or malformed)."""
    cleaned = list(dict.fromkeys(k.strip() for k in (keys or []) if k and k.strip()))
    if not cleaned:
        raise ValueError("keys must contain at least one notification key")
    if len(cleaned) > MAX_KEYS:
        raise ValueError(f"At most {MAX_KEYS} keys per call")
    bad = [k for k in cleaned if len(k) > 200 or not _KEY_RE.match(k)]
    if bad:
        raise ValueError(f"Not a notification key: {bad[:3]}")
    return cleaned


def build_feed(
    db: Session,
    *,
    status: str = "active",
    kinds: Optional[Sequence[str]] = None,
    severity: Optional[str] = None,
    account_id: Optional[int] = None,
    limit: int = DEFAULT_LIMIT,
    include_new_notes: bool = False,
    today: Optional[date] = None,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """The notification feed: thresholds, counts (before filters) and the filtered rows.

    ``status`` selects active (default), snoozed, dismissed or all. ``counts`` always describes
    every notification that is true right now, split by state, so the bell badge does not depend
    on the filters of one view.
    """
    if status not in STATUSES:
        raise ValueError(f"status must be one of {', '.join(STATUSES)}")
    if severity is not None and severity not in SEVERITIES:
        raise ValueError(f"severity must be one of {', '.join(SEVERITIES)}")
    now = now or utcnow()
    prune_old_states(db, now)
    thresholds = get_thresholds(db)
    candidates = compute_candidates(db, today=today, now=now, include_new_notes=include_new_notes, thresholds=thresholds)
    states = {row.key: row for row in db.query(NotificationState).all()}

    counts = {"active": 0, "attention": 0, "snoozed": 0, "dismissed": 0, "by_kind": {}}
    rows = []
    for candidate in candidates:
        state_row = states.get(candidate["key"])
        state = _state_of(state_row, now)
        counts[state] += 1
        if state == "active":
            counts["attention"] += candidate["severity"] != "info" or candidate["kind"] == "update_available"  # an update notice also lights the bell badge
            counts["by_kind"][candidate["kind"]] = counts["by_kind"].get(candidate["kind"], 0) + 1
        if status != "all" and state != status:
            continue
        if kinds and candidate["kind"] not in kinds:
            continue
        if severity and candidate["severity"] != severity:
            continue
        if account_id is not None and candidate["account_id"] != account_id:
            continue
        row = {k: v for k, v in candidate.items() if k != "_sort"}
        row["state"] = state
        row["snoozed_until"] = state_row.snooze_until.strftime("%Y-%m-%dT%H:%M:%S") if state == "snoozed" else None
        row["dismissed_at"] = state_row.dismissed_at.strftime("%Y-%m-%dT%H:%M:%S") if state == "dismissed" else None
        rows.append(row)

    limit = max(1, min(limit, MAX_LIMIT))
    from app.services.counts import activity_counts

    # The same activity numbers as the Activities page and the statistics (counts.py); personal accounts included
    # because their rows are listed (masked) in this feed.
    counts["activities"] = activity_counts(db, include_private=True, today=today, due_soon_days=thresholds["due_soon_days"])
    return {
        "enabled": True,
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%S"),
        "thresholds": thresholds,
        "counts": counts,
        "total": len(rows),
        "truncated": len(rows) > limit,
        "notifications": rows[:limit],
    }


def _upsert(db: Session, keys: List[str], now: datetime, snooze_until: Optional[datetime]) -> None:
    existing = {row.key: row for row in db.query(NotificationState).filter(NotificationState.key.in_(keys)).all()}
    for key in keys:
        row = existing.get(key)
        if row is None:
            db.add(NotificationState(key=key, dismissed_at=now, snooze_until=snooze_until))
        else:
            row.dismissed_at = now
            row.snooze_until = snooze_until
    db.commit()
    prune_old_states(db, now)


def dismiss(db: Session, keys: Iterable[str], now: Optional[datetime] = None) -> Dict[str, Any]:
    """Dismiss notification keys for good (until the data changes and produces a new key)."""
    cleaned = clean_keys(keys)
    now = now or utcnow()
    _upsert(db, cleaned, now, None)
    return {"dismissed": len(cleaned), "keys": cleaned}


def dismiss_all(
    db: Session,
    *,
    kinds: Optional[Sequence[str]] = None,
    account_id: Optional[int] = None,
    include_new_notes: bool = False,
    now: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Dismiss every currently active notification (optionally one kind / account). Returns the keys so the caller can undo."""
    now = now or utcnow()
    feed = build_feed(db, status="active", kinds=kinds, account_id=account_id, limit=MAX_LIMIT, include_new_notes=include_new_notes, now=now)
    keys = [row["key"] for row in feed["notifications"]]
    if keys:
        _upsert(db, keys, now, None)
    return {"dismissed": len(keys), "keys": keys}


def snooze(db: Session, keys: Iterable[str], days: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Hide notification keys for ``days`` days (1-3650; 3650 = until undone); they come back afterwards if still true."""
    if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= MAX_SNOOZE_DAYS:
        raise ValueError(f"days must be a whole number between 1 and {MAX_SNOOZE_DAYS}")
    cleaned = clean_keys(keys)
    now = now or utcnow()
    until = now + timedelta(days=days)
    _upsert(db, cleaned, now, until)
    return {"snoozed": len(cleaned), "keys": cleaned, "snoozed_until": until.strftime("%Y-%m-%dT%H:%M:%S")}


def restore(db: Session, keys: Iterable[str]) -> Dict[str, Any]:
    """Undo dismiss / snooze for keys; they are active again if the condition still holds."""
    cleaned = clean_keys(keys)
    removed = db.query(NotificationState).filter(NotificationState.key.in_(cleaned)).delete(synchronize_session=False)
    db.commit()
    return {"restored": removed, "keys": cleaned}
