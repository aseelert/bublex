"""
Feature flags
=============

Features that can be switched on/off by an admin (Settings → Admin → Features).

The *registry* below is code: it declares which features exist, their defaults,
whether they need database changes and which issue introduced them. Only admin
*overrides* are stored, in the ``feature_flags`` table (created by migration
``0002_feature_flags``). With no override the declared default applies, so an
install that never opens the Admin page behaves exactly like the defaults, and a
missing table (migration not yet applied) also falls back to the defaults.

New feature checklist (also in the upgrade docs): does it need a schema change?
a flag? a migration script? State all three in the issue/PR.
"""
import logging
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


# The areas of Settings → Admin → Features, in the order of its tabs (id → label). Every feature names one;
# ``test_every_feature_has_a_known_area`` fails otherwise, so nothing lands in an "Other" tab by accident.
AREAS: Dict[str, str] = {
    "ai": "AI",
    "notes": "Notes & work",
    "goals": "Goals",
    "capture": "Capture",
    "sources": "Sources",
    "connections": "Connections",
    "system": "Data & system",
}


@dataclass(frozen=True)
class Feature:
    key: str
    label: str
    description: str
    default: bool = True
    requires_db: bool = False  # needs schema changes (covered by a migration script)
    issue: Optional[str] = None
    area: str = ""  # one of AREAS: the tab of Settings → Admin → Features that holds the switch


FEATURES: List[Feature] = [
    Feature(
        key="ai",
        area="ai",
        label="AI",
        description="One switch for every AI function: off, nothing is sent to Ollama or to an outside model. It covers summaries, rewrite, titles, the AI Bubbler, playbooks, goal checks, the manager report chat, search by meaning and the search index. Off: the AI Bubbler is hidden, the other AI buttons and model pills are greyed out and a click on one opens this switch in Settings, AI, search finds words only, new and changed notes wait for the index, and the API and MCP answer AI calls with the error ai_off. Notes, activities, word search, export and backup work as before. Switched on again, the notes written meanwhile are indexed. The same switch is at the top of Settings, AI.",
        default=True,
        requires_db=False,
        issue="#94",
    ),
    Feature(
        key="vector_store",
        area="ai",
        label="Search by meaning (vector store)",
        description="Keep the vector store (Milvus Lite) and ask the embedding model for vectors, so search, the AI chat, related notes, the duplicate check, the account brief and the wiki also find notes by meaning. Off (also while AI is off, or when Milvus Lite cannot be opened at start): Milvus is never opened and no embedding is requested, search finds words only and says so, related notes use tags, account and words, the duplicate check compares title and text, notes are not queued for the index, backups leave the vector file out, and Index health and the Doctor say off. Switched on again, the notes written meanwhile are indexed; Index missing in Settings, AI, Search index catches the rest.",
        default=True,
        requires_db=False,
        issue="#114",
    ),
    Feature(
        key="ai_activity_from_note",
        area="ai",
        label="AI activity from note",
        description="Icon next to AI Summary that drafts a follow-up activity from a note.",
        issue="#7",
    ),
    Feature(
        key="recently_deleted",
        area="notes",
        label="Recently deleted notes",
        description="Deleting a note moves it to Settings, Archive, Recently deleted, where you can restore it complete or delete it for good. Nothing is removed from there by itself, so a note in it still counts for the free note limit until you delete it for good. Off: a note is deleted for good at once, as before; notes already in Recently deleted stay there.",
        default=False,
        requires_db=True,
        issue="#244",
    ),
    Feature(
        key="related_note_stacks",
        area="notes",
        label="Related-note stacks",
        description="Group notes joined by follows, blocks or duplicate links in the notes list into one stack that opens into their thread; also lets assistants stack notes over MCP (bublex_stack_note, bublex_unstack_note). Off: only notes you stack by hand are grouped.",
        issue="#2",
    ),
    Feature(
        key="accountless_activities",
        area="notes",
        label="Activities without an account",
        description="Allow activities with no customer account; they are stored on the default account.",
        issue="#4",
    ),
    Feature(
        key="prompt_management",
        area="ai",
        label="Prompt management",
        description="Create custom prompts and language variants, and choose which prompt each AI feature uses.",
        requires_db=True,
        issue="#9 #10 #11",
    ),
    Feature(
        key="transcript_context",
        area="ai",
        label="Transcript attachments as AI context",
        description="Mark or auto-detect transcript attachments and include them in AI Summary even when not vectorized.",
        requires_db=True,
        issue="#12",
    ),
    Feature(
        key="duplicate_check",
        area="notes",
        label="Duplicate warnings",
        description="Warn before creating a note, person, customer contact or opportunity that already exists, with an option to open the existing one.",
        issue="BL-019",
    ),
    Feature(
        key="email_capture",
        area="capture",
        label="Email capture",
        description="Create an e-mail note from a dropped .eml file or pasted e-mail text (Settings → Email capture, REST and MCP).",
        requires_db=True,
        issue="BL-037",
    ),
    Feature(
        key="backup_restore",
        area="system",
        label="Restore from the UI",
        description="Restore the database from a backup in Settings → Backup & Scheduler (verifies the backup and saves the current database first). Switch off to keep restores to the command line.",
        issue="BL-039",
    ),
    Feature(
        key="backup_encryption",
        area="system",
        label="Encrypted backups",
        description="Offer passphrase encryption of backup files in Settings → Backup & Scheduler (the live database stays unencrypted). Backups that are already encrypted can always be restored.",
        default=False,
        requires_db=True,
        issue="BL-039",
    ),
    Feature(
        key="email_watcher",
        area="capture",
        label="Email folder watcher",
        description="Import .eml files from a folder you choose in Settings → Email capture every few minutes and move them to a processed subfolder.",
        default=False,
        requires_db=True,
        issue="BL-037",
    ),
    Feature(
        key="voice_notes",
        area="capture",
        label="Voice notes",
        description="Record in the note editor and transcribe on this computer with faster-whisper (optional package and model, never downloaded automatically).",
        default=False,
        issue="BL-035",
    ),
    Feature(
        key="calendar_ics",
        area="capture",
        label="Calendar (ICS)",
        description="Download activities and dated notes as .ics, subscribe to a calendar feed of open activities, and import an .ics event as a meeting note.",
        requires_db=True,
        issue="BL-036",
    ),
    Feature(
        key="today_digest",
        area="notes",
        label="Today digest",
        description="The Today page and a notification bell that remembers what you dismissed or snoozed: overdue and due-soon activities, stale accounts and opportunities, search-index problems. Switch off to get the old bell that rebuilds due dates in the browser.",
        requires_db=True,
        issue="BL-009 BL-033",
    ),
    Feature(
        key="agent_chat",
        area="ai",
        label="Agent chat",
        description="A chat button on every page that lets a model look things up and, after your confirmation, create notes and activities using Bublex's own tools. Runs on the local Ollama by default; external providers (Claude, ChatGPT, others) can be added in the chat settings and then receive the text the agent reads. While off, the endpoints answer 403 and the button is hidden.",
        default=False,
        requires_db=False,
        issue="agent-chat",
    ),
    Feature(
        key="update_check",
        area="system",
        label="Update check",
        description="Check once a day whether a newer version exists and tell you in the notification bell and in Settings, Admin. A git checkout compares with the main branch of its git remote (git fetch); a Homebrew install compares with the release tags of the public repository (git ls-remote). Nothing about your data is sent. On by default since the repository is public on github.com; switch it off for a computer that must not contact it. It never pulls or restarts anything.",
        default=True,
        requires_db=False,
        issue="#122",
    ),
    Feature(
        key="update_apply",
        area="system",
        label="Update now",
        description="Lets Settings, Admin (and the terminal command) update this git checkout for you: back up the SQLite database and the vector store first, git pull --ff-only, install dependencies only if they changed, restart the backend. Needs the Update check. Off by default; an assistant (MCP) can never start it.",
        default=False,
        requires_db=False,
        issue="#136",
    ),
    Feature(
        key="account_export_import",
        area="system",
        label="Account export and import",
        description="Hand a single customer account over as a portable .bublex-account file (optionally encrypted with a passphrase) and import such a file, merging into an account, replacing it (existing items are archived, nothing is deleted) or creating a new one. Sensitive notes are only ever exported inside an encrypted file. While off, the export and import endpoints answer 403 and the MCP tools refuse.",
        default=False,
        requires_db=True,
        issue="#113",
    ),
    Feature(
        key="mcp_token_required",
        area="connections",
        label="MCP token required",
        description="MCP clients must send the token shown in Settings → MCP (Authorization: Bearer …). Switch off only if a client cannot send headers; the Origin, Host and Content-Type checks stay active.",
        requires_db=True,
        issue="BL-001",
    ),
    Feature(
        key="personal_sources",
        area="sources",
        label="Personal sources",
        description="Read a local markdown wiki, the PreSales Loop and Bob Shell tasks (read-only): Settings → My sources with a sync, the PreSales Loop page and a Wiki card on the account page.",
        default=False,
    ),
    Feature(
        key="personal_sources_presales_loop",
        area="sources",
        label="PreSales Loop",
        description="The PreSales Loop part of personal sources: its page in the top navigation, its entries, to-dos and planned items in the sync, the account overview and the questions, and the MCP tool. Needs Personal sources. On by default; switch it off to hide and ignore the PreSales Loop completely.",
        default=True,
    ),
    Feature(
        key="personal_sources_default_plays",
        area="sources",
        label="Default plays",
        description="With no plays file set, the account overview and the questions use the five plays Bublex ships (CDC, Confluent, Sentinel, nimbus.data, real-time and agentic AI), each matched to the account from its own notes and contact job titles. Nothing is written. Needs Personal sources. On by default; a plays file replaces them.",
        default=True,
    ),
    Feature(
        key="personal_sources_builtin_playbooks",
        area="sources",
        label="Built-in playbooks",
        description="Offer the five sales methods Bublex ships (discovery, demo, case for change, buyer enablement, business case) as playbooks on the account, next to the skills in your skill folders. Needs Personal sources. On by default; a skill of your own with the same name wins.",
        default=True,
    ),
    Feature(
        key="personal_sources_verify_people",
        area="sources",
        label="Check people in playbook answers",
        description="After a playbook answer, compare every \"Name (unit · title)\" the local model wrote with the org chart and the account's contacts: a wrong unit or title is replaced by the real one, a name found in neither is marked, and a line under the answer says what changed. Reasons the model gives are not checked. Needs Personal sources. On by default.",
        default=True,
    ),
    Feature(
        key="personal_sources_play_status",
        area="sources",
        label="Play status on the account",
        description="Give each play on the account overview one status: an open opportunity for it (and its stage), talked about with the customer but no opportunity yet (marked, the one to act on), or not raised yet. An opportunity belongs to a play when its title or a linked note names a play keyword. Needs Personal sources. On by default.",
        default=True,
    ),
    Feature(
        key="personal_sources_knowledge_pages",
        area="sources",
        label="Knowledge pages for every account",
        description="Use the wiki pages that are about no single account and name no customer (products, features, answers, concepts, how-tos) for the questions and playbooks of every account. A page or passage that names another account in Bublex, or another account page of the wiki or its people, is left out, and so are index, log and source pages. Off: only topic pages (type theme, topic, session, series, product, initiative) and pages that name the account are used, as before. Needs Personal sources. On by default.",
        default=True,
    ),
    Feature(
        key="personal_sources_monday",
        area="sources",
        label="monday.com boards for accounts",
        description="Read the monday.com boards set in Settings → My sources with your own API token (from a file, never stored in Bublex) and sync their items into the mapped accounts as notes, and your own open items with a date as activities. Read-only: only queries are sent.",
        default=False,
    ),
    Feature(
        key="personal_sources_news",
        area="sources",
        label="News feeds for accounts",
        description="Download the public RSS/Atom feeds set in Settings → My sources (e.g. a company newsroom, a vendor blog, the customer's newsroom) and match them to each account's plays and topics on this machine. The only outbound requests of personal sources; nothing about accounts is sent.",
        default=False,
    ),
    Feature(
        key="linkedin_outreach",
        area="connections",
        label="LinkedIn outreach",
        description="Draft LinkedIn outreach messages with the local model and track who you contacted per account (sent, accepted, responded, ghosted), including pasted info about a person with an AI TL;DR: the LinkedIn link in the top navigation, the account button and Settings → LinkedIn. While off, the LinkedIn endpoints answer 403 and the entries are hidden; saved contacts and messages are kept.",
        default=True,
        requires_db=True,
    ),
    Feature(
        key="ai_external_features",
        area="ai",
        label="External models for AI features",
        description="Let each AI feature (summaries, rewrite, titles, manager report, LinkedIn drafts, playbooks, ...) run on Claude, ChatGPT or Bob Shell instead of the local Ollama (Settings → AI → Models per feature). The note text of that feature is then sent to the chosen provider through its API or Bob. While off, every feature uses the local Ollama and the routes are ignored. Embeddings always stay local.",
        default=False,
        requires_db=False,
    ),
    Feature(
        key="page_tabs",
        area="notes",
        label="Remember open pages",
        description="Pages you opened (Manager report, Search, Today, an account, an opportunity, Settings, ...) stay as you left them while you work elsewhere: the dock icons bring each page back with its filters, a generated report, search results and scroll position, and Notes returns to the account and note you had open. A small dot under a dock icon marks a remembered page. Up to 8 pages are kept (the least recently used goes first); a reload starts them fresh. While off, every page starts fresh when you open it, as before.",
        default=True,
        requires_db=False,
        issue="page-tabs",
    ),
    Feature(
        key="entity_history",
        area="notes",
        label="Change history",
        description="Keep an append-only log of changes to accounts, activities, opportunities, people, customer contacts and (create, archive, delete only) notes, shown in History popovers and by the MCP tool bublex_get_history. Entries older than 365 days are removed once a day. Sensitive notes are logged without title or text. Switch off to stop writing new entries; existing ones stay readable.",
        default=True,
        requires_db=True,
        issue="entity-events",
    ),
    Feature(
        key="promises_tracker",
        area="notes",
        label="Promises tracker",
        description="\"Find promises\" in the note view lists every commitment in a note (next steps, open checkboxes, \"I will send ...\") as one review card: we owe or they owe, owner, due date. Nothing is created until you confirm. Also shows \"You owe / They owe\" counts on the account activities.",
        default=True,
        requires_db=False,
        issue="promises-tracker",
    ),
    Feature(
        key="goals",
        area="goals",
        label="Goals",
        description="Yearly goals with their achievements (the Goals page in the dock): add goals per year, record achievements by hand or from notes, archive, restore and export a year as Markdown.",
        default=True,
        requires_db=True,
        issue="goals",
    ),
    Feature(
        key="goal_matching",
        area="goals",
        label="Goals from notes",
        description="When a note is saved or an activity is completed, check it against the active goals of its year with the AI (the year check on the Goals page looks through past and archived ones too). Matches wait in To review on the Goals page. Sensitive notes are never checked. Needs \"Goals\".",
        default=True,
        requires_db=True,
        issue="goals",
    ),
    Feature(
        key="goal_auto_add",
        area="goals",
        label="Goals: add clear matches at once",
        description="A match the AI calls clear is added as an achievement at once (with Undo) instead of waiting in To review. Off by default: in a check against real notes, a local model was right about only a third of its clear matches. Needs \"Goals from notes\".",
        default=False,
        issue="goals",
    ),
    Feature(
        key="goal_match_on_save",
        area="goals",
        label="Goals: check every note when it is saved",
        description="Check a note right after it is saved (and an activity when it is completed) against the goals of its year. Off by default: with a local model and many goals this keeps the AI busy all day. The year review on the Goals page looks through everything in one run instead. Needs \"Goals from notes\".",
        default=False,
        issue="goal-review",
    ),
    Feature(
        key="goal_review",
        area="goals",
        label="Goals: year review",
        description="The guided year review on the Goals page: one analysis run (it can take a while, for example over lunch), then proposals that merge entries, critical questions with three answers each, and a suggested status per goal. Everything it changes can be taken back. Needs \"Goals\".",
        default=True,
        requires_db=True,
        issue="goal-review",
    ),
    Feature(
        key="mcp_admin_tools",
        area="connections",
        label="Assistants: delete, import and maintenance tools",
        description="Offer assistants (MCP clients such as Claude or Bob, and the AI Bubbler) the tools that delete records, import or export whole files, rebuild the search index, run or change auto-archive, move the attachment storage and set up webhooks. Off: these tools are not listed, cost no tokens and a call is refused; reading, searching, creating, editing and archiving stay, and so do the read-only status tools. Assistants read the tool list when they connect, so reconnect them after changing this.",
        default=True,
        requires_db=False,
        issue="mcp-tools",
    ),
    Feature(
        key="webhooks",
        area="connections",
        label="Outgoing webhooks",
        description="Call a URL when a note is created, an activity is completed or the stage of an opportunity changes (Settings → Webhooks). The call carries ids and titles only, never note text, and is signed with a secret (HMAC-SHA256). Local addresses are normal; a webhook to an address on the internet is marked and sends event data off this computer. While off, nothing is sent; the saved webhooks are kept.",
        default=False,
        requires_db=False,
        issue="webhooks",
    ),
    Feature(
        key="review_deck",
        area="capture",
        label="Review deck (PowerPoint)",
        description="A Review deck button on the account page that makes a PowerPoint file for a customer review from the account's customer notes, finished and open activities, opportunities and people. The preview shows every line and lets you take lines out. Sensitive notes are never in it; internal notes, goals, stages and amounts only when ticked. Made on this computer without AI. Off: the button, the API and the MCP tool are not available.",
        default=True,
        requires_db=False,
        issue="#274",
    ),
    Feature(
        key="contacts_import",
        area="capture",
        label="Contacts import",
        description="Settings, Connected tools, Contacts: customer contacts from a vCard file (.vcf) or, with the Bublex Mac app, from the Contacts app. A preview shows what is new, what gets filled in and what differs; only what you tick is written. Nothing is written back to the Contacts app. Off: the import, its API and its MCP tool are not available, and the Mac app does not offer it.",
        default=False,
        requires_db=False,
        issue="#279",
    ),
    Feature(
        key="shortcuts",
        area="capture",
        label="Shortcuts and Siri",
        description="Save a note or an activity and hear what is due today with an Apple shortcut or Siri: three small addresses a shortcut on the Mac or an iPhone (with a script token) can call. The actions of the Mac app need an app signed with an Apple developer team. An unclear customer name creates nothing. Off: the actions answer that they are switched off and create nothing.",
        default=False,
        requires_db=False,
        issue="#277",
    ),
    Feature(
        key="task_sync",
        area="connections",
        label="Task sync",
        description="Settings, Connected tools, Tasks: open activities appear as tasks in one list of Todoist, Microsoft To Do or Apple Reminders (Reminders with the Bublex Mac app), and ticking one off counts in both. Title, date and account name are sent, never the description; activities linked to a sensitive note are left out. Nothing is deleted on either side. Off: nothing is sent, no background job runs, and the API and the MCP tool are not available.",
        default=False,
        requires_db=False,
        issue="#276",
    ),
    Feature(
        key="chat_capture",
        area="capture",
        label="Chats as notes",
        description="Home, Capture: paste a Slack or Teams chat, or the link of a message, and save it as a note after a preview. Pasted text stays on this computer. A link is read with your own Slack token or Microsoft sign-in, only that thread and only when you ask. Off: the button, the API and the MCP tool are not available and nothing is read.",
        default=False,
        requires_db=False,
        issue="#275",
    ),
    Feature(
        key="company_search",
        area="connections",
        label="Company search",
        description="Search page: a button that looks for the same words in Confluence and SharePoint and lists the pages with a link. Only the words are sent, only on a click or when an assistant you connected through MCP searches, and the results are not stored. Off: the button, the API and the MCP tool are not available and nothing is sent.",
        default=False,
        requires_db=False,
        issue="#278",
    ),
    Feature(
        key="notebook_export",
        area="connections",
        label="NotebookLM",
        description="Note menu and account page: send a note or the notes of an account to a notebook in NotebookLM, or save the same text as a Markdown file. The exact text is shown first; sensitive and archived notes are never sent. Needs your own Google project. Off: the buttons, the API and the MCP tool are not available and nothing is sent.",
        default=False,
        requires_db=False,
        issue="#280",
    ),
]

_BY_KEY = {f.key: f for f in FEATURES}


def get_feature(key: str) -> Optional[Feature]:
    return _BY_KEY.get(key)


def _overrides(db: Session) -> Dict[str, bool]:
    try:
        rows = db.execute(text("SELECT key, enabled FROM feature_flags")).all()
    except Exception:  # table not created yet (migration pending)
        db.rollback()
        return {}
    return {key: bool(enabled) for key, enabled in rows}


def is_enabled(db: Session, key: str) -> bool:
    """Effective state of a feature: admin override, else the declared default."""
    feature = _BY_KEY.get(key)
    if feature is None:
        return False
    return _overrides(db).get(key, feature.default)


def list_features(db: Session) -> List[Dict[str, Any]]:
    overrides = _overrides(db)
    return [
        {
            "key": f.key,
            "label": f.label,
            "description": f.description,
            "default": f.default,
            "enabled": overrides.get(f.key, f.default),
            "overridden": f.key in overrides,
            "requires_db": f.requires_db,
            "issue": f.issue,
            "area": f.area,
        }
        for f in FEATURES
    ]


def set_enabled(db: Session, key: str, enabled: bool) -> None:
    """Store an override; resetting to the default removes the row."""
    feature = _BY_KEY[key]
    if enabled == feature.default:
        db.execute(text("DELETE FROM feature_flags WHERE key = :key"), {"key": key})
    else:
        db.execute(text("DELETE FROM feature_flags WHERE key = :key"), {"key": key})
        db.execute(text("INSERT INTO feature_flags (key, enabled) VALUES (:key, :enabled)"), {"key": key, "enabled": enabled})
    db.commit()
    if key == "ai":  # one switch for all AI: forget the cached state, re-queue the index when switched on
        from app.services import ai_switch

        ai_switch.switched(enabled)
    elif key == "vector_store":  # search by meaning (#114): the same, for the vector store alone
        from app.services import vector_store

        vector_store.switched(enabled)
