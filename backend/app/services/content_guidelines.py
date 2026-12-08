"""Formatting guidelines for notes and activities written by AI clients (MCP tools, the in-app assistant).

One source of truth:

* ``GUIDE_NOTE`` / ``GUIDE_ACTIVITY`` / ``guide_text()``: the text clients read (tool ``bublex_get_formatting_guide``,
  the assistant's system prompt, the short hints in the tool descriptions).
* ``normalize_markdown(text, kind, title)``: fixes the safe things automatically and reports what it did and what
  it only advises. It never changes the meaning of the text.

The rules only use what the note editor can show: GFM markdown with ``##`` / ``###`` headings, bold, italic, bullet,
numbered and task lists, tables with a header row, quotes, inline code, code blocks and links.
"""
import re
from dataclasses import dataclass, field
from datetime import date
from typing import List, Optional

NOTE = "note"
ACTIVITY = "activity"

TITLE_MAX = 80
ACTIVITY_DESCRIPTION_MAX = 600

# Short hint appended to the create/update tool descriptions (the model reads it on every call).
HINT_NOTE = (
    "Write content as clean markdown: no # H1 (the title is separate), ## and ### headings, '- ' bullets, GFM tables with a "
    "header row, dates as DD.MM.YYYY, times as HH:MM, people by name, no HTML. Preserve supplied Markdown and table rows when asked. "
    "Notes drafted from long raw material get a ## Summary first, next steps as "
    "'- [ ] **Owner**: action (by DD.MM.YYYY)'; preserve existing content unless the user asks for an edit or a shorter rewrite. A new event goes on TOP "
    "as '## Update DD.MM.YYYY' (newest first; use add_update on bublex_update_note). Mention other notes as 'Note 130' (it becomes a link /notes/130). History lists and timeline tables run newest first (latest row on top, oldest at the bottom). Longer notes: ## Summary with a '> ' status quote first, tables of two or three short columns, a '> ' key message at the top of every update. Safe fixes are applied "
    "automatically and reported in formatting_notes; tables, summaries and updates: bublex_get_formatting_guide."
)
HINT_ACTIVITY = (
    "Title: short verb phrase without a date. Description: one or two lines, a '- [ ] ' checklist when there are steps, no "
    "headings or HTML, dates in text as DD.MM.YYYY. Fixes are reported in formatting_notes; the full guide is bublex_get_formatting_guide."
)

GUIDE_NOTE = """NOTES (title + content)
Title: short and specific (up to 80 characters), the topic only. No date in it (use due_date), no trailing period, no markdown.
Content: GitHub-flavoured markdown, the same structure the note editor shows.
- Headings: ## for sections and ### for sub-sections. Never # (H1): the title is shown separately and must not be repeated in the body.
- Meeting notes use these sections, in this order, leaving out empty ones: ## Goal, ## What we discussed, ## Decisions, ## Next steps (and ## Open points when needed). Other notes: short ## sections that fit the topic.
- Lists: '- ' for bullets (one level of indent = 2 spaces), '1.' for ordered steps, '- [ ]' / '- [x]' for tasks. Put a blank line before a list and between sections.
- Tables: GFM with a header row and a separator row ('| Item | Value |' then '| --- | --- |'), a blank line before and after, short cells, no line breaks inside a cell. Use a table only for data with columns.
- Emphasis: **bold** for key terms, decisions and numbers, *italic* sparingly. No ALL CAPS, no emoji in headings, no horizontal-rule decoration.
- Dates in the text: DD.MM.YYYY ('26.11.2026'), the same style everywhere in a note (structured fields such as due_date stay YYYY-MM-DD). Times: 24-hour HH:MM ('14:30'). Ranges: '09:00-10:30'. Never 'tomorrow' or 'next Friday': write the date.
- People: by name ('Priya Raman'), with role or company in the first mention if useful; add an e-mail address only for a new person, in parentheses after the name.
- Product and company names: plain text exactly as spelled ('nimbus.data', 'Orbit2'). The app highlights product names itself: no bold, links or backticks for them.
- Code or commands only in `inline code` or a fenced block with a language. Links as [text](https://...).
- No HTML (<br>, <b>, <p>, <table>), no images by URL, no trailing spaces, no more than one blank line in a row."""

GUIDE_ACTIVITY = """ACTIVITIES (title + description)
Title: a short verb phrase for one outcome ('Send sizing proposal', 'Book follow-up workshop'), up to 80 characters. No date or time in it (use due_date, due_time), no account name (the activity belongs to the account), no trailing period.
Description: optional, one or two short lines of context, plain text or light markdown. When there are steps, a task list ('- [ ] Collect usage numbers'). No headings, no tables, no HTML, no # H1.
Dates: due_date as YYYY-MM-DD (structured field); in the description text DD.MM.YYYY. Times: due_time / due_end_time as HH:MM (24 hours). Resolve 'tomorrow' or 'next Friday' to a real date.
People by name (assigned_person_ids carries the assignment). Product names plain. Status stays open unless the user says otherwise.
Keep long material in a note and link it with note_ids instead of pasting it into the description."""


WRITING = "writing"

GUIDE_WRITING = """WRITING PLAYBOOK (what to use when)
Choose the form by the content:
- Table: three or more items that share the same two to four attributes (participants with role and company, products with
  quantity and price, options compared side by side, a timeline of dates). Two items or free text: bullets.
  A history or timeline table (also in a new note) is sorted newest first: the latest row on top, the oldest at the bottom,
  with a Status column (Current / Open / Done / Superseded) when entries are outdated by later ones. Never a
  one-column table, never a table for a single item, no long sentences in cells.
- Keep tables narrow: two or three columns, short cells. Put contact details (e-mail, phone) of the main person in one line
  below the table, not in extra columns. Several small tables with a ### heading read better than one wide one.
- Bullets for facts and findings, '1.' for steps in order, '- [ ]' only for things somebody has to do.
- **Bold** the decision, the number or the date a reader looks for; at most a few per section.
Layout of a longer note (the "briefing" layout, the order a reader wants):
1. ## Summary: a '> ' quote with the current status in one or two sentences, then two to four bullets (what happened, number, what is open).
2. ## Next steps: open tasks first, done tasks ('- [x]') below them.
3. A '---' line, then the overview sections: ## Verlauf / history table, requirements, competition, contacts, each with a short '> ' quote when one sentence says it all.
4. A '---' line, then the updates: every '## Update DD.MM.YYYY' starts with a '> ' quote holding its key message, followed by two to four bullets. Newest first.
Use '---' only between these big parts, not between every section. Always leave a blank line before and after headings, tables, quotes and lists.
Summarising:
- When the user supplies prepared Markdown to save or asks for the full text, keep its wording, sections and table rows.
  Length alone is no reason to condense it. Apply the summary guidance below when drafting from raw material or when the user asks for a summary.
- Long raw material (a transcript, a chat or an e-mail thread): start the note with ## Summary, two to
  four bullets: what happened, what was decided, the next step with owner and date. Then the detailed sections.
- Condense, do not copy: one bullet per point, the speaker's name when it matters ('Sam Rivera: approval runs
  through the company'). Quote a sentence word for word only when the exact wording matters, as a '> ' quote with the name.
- Keep facts, numbers, names and dates exactly; leave out greetings, small talk and repetitions. Say what is still open.
Action items:
- In a note they go under ## Next steps as '- [ ] **Owner**: action (by DD.MM.YYYY)'; leave out the owner or the date
  when nobody named them, never invent them.
- Next steps with an owner and a date are candidates for activities: offer to create them (one activity per outcome,
  short verb title, linked to the note with note_ids) instead of repeating the note text in the description.
Updating an existing note:
- For a full rewrite, read the note with bublex_get_note and follow next_content_offset until null. Keep its structure, headings
  and wording wherever the user did not request a change. For an additive update, use add_update to preserve the original on the server.
- Put new information into the section where it belongs (a new decision under ## Decisions, a new task under
  ## Next steps). When it is a new event (a call, an answer from the customer), add a section '## Update DD.MM.YYYY'
  at the TOP of the note, above everything else, with the source ('Chat with Sam Rivera'): the newest update comes
  first, so the latest status is read first and the story reads from bottom to top. With bublex_update_note pass the
  update as add_update (just the new text) and Bublex puts it on top with today's date.
- Never drop existing content unless the user asks; tick a task ('- [x]') instead of deleting it when it is done.
- If the new information contradicts the note, keep the old line and add the correction in the newest update section.
Answers in the chat (not stored):
- Lead with the answer in one sentence, then bullets; a table only when comparing several items; no headings in short
  answers. Name notes and activities with their number and title ('#136 Data Quality Tool'). Same language as the user."""

# Always part of the in-app assistant's instructions, also when the user wrote their own system prompt.
ASSISTANT_RULES = (
    "Writing rules for everything you store (always apply them, even if other instructions are shorter):\n"
    + GUIDE_WRITING
)


def guide_text(kind: Optional[str] = None) -> str:
    if kind == NOTE:
        return GUIDE_NOTE
    if kind == ACTIVITY:
        return GUIDE_ACTIVITY
    if kind == WRITING:
        return GUIDE_WRITING
    return GUIDE_NOTE + "\n\n" + GUIDE_ACTIVITY + "\n\n" + GUIDE_WRITING


@dataclass
class Normalized:
    text: Optional[str]
    fixed: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)

    @property
    def notes(self) -> List[str]:
        """Compact list for a tool result: what was fixed, then what is only advised."""
        return [f"fixed: {item}" for item in self.fixed] + [f"check: {item}" for item in self.warnings]


_FENCE = re.compile(r"^\s*(```|~~~)")
_HEADING = re.compile(r"^ {0,3}(#{1,6})([ \t]+|(?=[^#\s]))(\S.*?)[ \t]*$")
_BULLET = re.compile(r"^(\s*)[*+•·▪–—]\s+(?=\S)")
_ORDERED = re.compile(r"^(\s*)(\d{1,3})[)]\s+(?=\S)")
_TASK_FIX = re.compile(r"^(\s*[-] )\[( |x|X)?\][ \t]+(?=\S)")
_LIST_LINE = re.compile(r"^\s*(?:[-*+]|\d{1,3}[.)])\s+")
_TABLE_ROW = re.compile(r"^\s*\|.*\|\s*$")
_TABLE_SEP = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$")
_NOTE_REF = re.compile(r"\b(Notes?|Notiz(?:en)?)(\s+)#?(\d{1,6})\b(?!\]|\()", re.IGNORECASE)
_PROTECTED = re.compile(r"(\[[^\]]*\]\([^)]*\)|`[^`]*`|https?://\S+)")
_DOTTED_DATE = re.compile(r"(?<![\w./:-])\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}(?![\w.]*\d)(?![/\w-])")
_ISO_DATE = re.compile(r"(?<![\w./:-])(?:19|20)\d{2}-\d{2}-\d{2}(?![\w-])")
_SLASH_DATE = re.compile(r"(?<![\w./:-])\d{1,2}/\d{1,2}/(?:\d{2}|\d{4})(?![\w/])")
_AMPM = re.compile(r"\b\d{1,2}(?::\d{2})?\s?(?:am|pm|AM|PM)\b")
_EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿⭐⭕️]")
_TAG = re.compile(r"</?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>")
_INLINE_CODE = re.compile(r"(`[^`\n]*`)")


def _split_code(line: str):
    """Yield (segment, is_code) so inline code is never rewritten."""
    for part in _INLINE_CODE.split(line):
        if part:
            yield part, part.startswith("`") and part.endswith("`") and len(part) > 1


def _html_to_markdown(line: str, in_table: bool) -> str:
    br = " / " if in_table else "\n"
    line = re.sub(r"<br\s*/?>", br, line, flags=re.I)
    line = re.sub(r"</?(?:b|strong)\s*>", "**", line, flags=re.I)
    line = re.sub(r"</?(?:i|em)\s*>", "*", line, flags=re.I)
    line = re.sub(r"</?code\s*>", "`", line, flags=re.I)
    line = re.sub(r"<a\s+[^>]*href=[\"']([^\"']+)[\"'][^>]*>(.*?)</a>", r"[\2](\1)", line, flags=re.I)
    line = re.sub(r"<h([1-6])[^>]*>(.*?)</h\1>", lambda m: "#" * int(m.group(1)) + " " + m.group(2), line, flags=re.I)
    line = re.sub(r"<li[^>]*>", "- ", line, flags=re.I)
    line = re.sub(r"</li\s*>|</?(?:ul|ol)[^>]*>", "", line, flags=re.I)
    line = re.sub(r"</p\s*>", "\n", line, flags=re.I)
    line = re.sub(r"<p[^>]*>", "", line, flags=re.I)
    return line


def _norm_title(value: str) -> str:
    return re.sub(r"[\W_]+", " ", value or "").strip().lower()


def check_title(title: Optional[str], kind: str, has_date: bool = True) -> Normalized:
    """Clean a title (surrounding markdown, trailing period) and advise on the rest."""
    result = Normalized(title)
    if not isinstance(title, str):
        return result
    cleaned = title.strip()
    cleaned = re.sub(r"^#{1,6}\s+", "", cleaned)
    cleaned = re.sub(r"^(\*\*|__)(.+)\1$", r"\2", cleaned).strip()
    if cleaned.endswith(".") and not cleaned.endswith(".."):
        cleaned = cleaned[:-1].rstrip()
    if cleaned != title.strip():
        result.fixed.append("title cleaned (markdown marks or trailing period removed)")
    result.text = cleaned or title.strip()
    if len(result.text) > TITLE_MAX:
        result.warnings.append(f"title is {len(result.text)} characters; keep it under {TITLE_MAX}, move detail to the content")
    if re.match(r"^\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.(\d{2}|\d{4}))\b", result.text):
        result.warnings.append("title starts with a date; use due_date for it")
    if result.text.isupper() and len(result.text) > 6:
        result.warnings.append("title is ALL CAPS; use sentence case")
    return result


def _link_note_refs(line: str) -> str:
    """'Note 130' / 'Notiz 130' -> '[Note 130](/notes/130)', leaving existing links, inline code and URLs alone."""
    parts = _PROTECTED.split(line)
    for i in range(0, len(parts), 2):  # even parts are outside the protected spans
        parts[i] = _NOTE_REF.sub(lambda m: f"[{m.group(1)}{m.group(2)}{m.group(3)}](/notes/{m.group(3)})", parts[i])
    return "".join(parts)


def normalize_markdown(text: Optional[str], kind: str = NOTE, title: Optional[str] = None) -> Normalized:
    """Fix safe formatting problems in ``text`` and collect advice. Never changes the meaning."""
    result = Normalized(text)
    if not isinstance(text, str) or not text.strip():
        return result
    fixed: List[str] = []
    warnings: List[str] = []

    def fix(message: str) -> None:
        if message not in fixed:
            fixed.append(message)

    def warn(message: str) -> None:
        if message not in warnings:
            warnings.append(message)

    source = text.replace("\r\n", "\n").replace("\r", "\n")
    if source != text:
        fix("line endings normalised")

    # 1. Simple HTML -> markdown (outside code fences).
    lines: List[str] = []
    fence = False
    html_changed = False
    for raw in source.split("\n"):
        if _FENCE.match(raw):
            fence = not fence
            lines.append(raw)
            continue
        if fence or "<" not in raw:
            lines.append(raw)
            continue
        converted = _html_to_markdown(raw, bool(_TABLE_ROW.match(raw)))
        if converted != raw:
            html_changed = True
        lines.extend(converted.split("\n"))
    if html_changed:
        fix("simple HTML converted to markdown")
    if fence:
        warn("a code fence is not closed")

    # 2. Per-line fixes outside fences.
    out: List[str] = []
    fence = False
    headings: List[int] = []  # indexes in out that are headings
    for raw in lines:
        if _FENCE.match(raw):
            fence = not fence
            out.append(raw.rstrip())
            continue
        if fence:
            out.append(raw)
            continue
        line = raw.rstrip()
        if line != raw:
            fix("trailing spaces removed")
        m = _HEADING.match(line)
        if m and (m.group(2) or len(m.group(1)) >= 2):  # "#tag" is not a heading, "##Goal" is
            if not m.group(2):
                fix("space added after # in a heading")
            out.append(f"{m.group(1)} {m.group(3).strip()}")
            headings.append(len(out) - 1)
            continue
        b = _BULLET.match(line)
        if b:
            line = f"{b.group(1)}- " + line[b.end():]
            fix("bullets normalised to '- '")
        o = _ORDERED.match(line)
        if o:
            line = f"{o.group(1)}{o.group(2)}. " + line[o.end():]
            fix("numbered items normalised to '1.'")
        t = _TASK_FIX.match(line)
        if t and t.group(0) != f"{t.group(1)}[{(t.group(2) or ' ').lower()}] ":
            line = f"{t.group(1)}[{(t.group(2) or ' ').lower()}] " + line[t.end():]
            fix("task list boxes normalised to '- [ ]' / '- [x]'")
        linked = _link_note_refs(line)
        if linked != line:
            fix("note references turned into links")
            line = linked
        out.append(line)

    # 3. Headings: drop a duplicated title, then keep the hierarchy under ## (the title is the H1).
    title_key = _norm_title(title or "")
    if headings:
        first = headings[0]
        first_text = out[first].lstrip("#").strip()
        first_level = len(out[first]) - len(out[first].lstrip("#"))
        before_content = all(not l.strip() for l in out[:first])
        if first_level <= 2 and before_content and title_key and _norm_title(first_text) == title_key:
            del out[first]
            headings = [h - 1 for h in headings[1:]]
            while out and not out[0].strip():
                out.pop(0)
                headings = [h - 1 for h in headings]
            fix("heading that repeated the title removed")
    levels = [len(out[h]) - len(out[h].lstrip("#")) for h in headings]
    if levels:
        shift = 1 if 1 in levels else 0
        if shift:
            fix("# headings demoted (the title is the only H1)")
        if any(level + shift > 3 for level in levels):
            fix("headings deeper than ### flattened to ###")
        for h, level in zip(headings, levels):
            new_level = min(level + shift, 3)
            if new_level != level:
                out[h] = "#" * new_level + out[h][level:]
    for h in headings:
        if h < len(out) and _EMOJI.search(out[h]):
            warn("emoji in a heading; use plain text headings")
            break

    # 4. Blank lines around headings, tables and lists; collapse runs of blank lines.
    spaced: List[str] = []
    fence = False
    prev_kind = ""  # 'blank' | 'heading' | 'table' | 'list' | 'text' | 'fence'
    table_rows: List[int] = []
    for idx, line in enumerate(out):
        if _FENCE.match(line):
            if not fence and spaced and spaced[-1].strip() and prev_kind in ("heading", "table"):
                spaced.append("")
            fence = not fence
            spaced.append(line)
            prev_kind = "fence"
            continue
        if fence:
            spaced.append(line)
            continue
        if not line.strip():
            if prev_kind != "blank" and spaced:
                spaced.append("")
            prev_kind = "blank"
            continue
        is_heading = bool(re.match(r"^#{1,6} ", line))
        is_table = bool(_TABLE_ROW.match(line))
        is_list = bool(_LIST_LINE.match(line))
        kind_now = "heading" if is_heading else "table" if is_table else "list" if is_list else "text"
        need_blank = False
        if spaced and prev_kind not in ("blank",):
            if is_heading or prev_kind == "heading":
                need_blank = True
            elif is_table and prev_kind != "table":
                need_blank = True
            elif prev_kind == "table" and not is_table:
                need_blank = True
            elif is_list and prev_kind == "text" and not line.startswith((" ", "\t")):
                need_blank = True
        if need_blank:
            spaced.append("")
            fix("blank lines added around headings, tables and lists")
        if is_table:
            table_rows.append(len(spaced))
        spaced.append(line)
        prev_kind = kind_now
    while spaced and not spaced[-1].strip():
        spaced.pop()
    result_text = "\n".join(spaced)
    if "\n\n\n" in source:
        fix("extra blank lines removed")

    # 5. Advice only: things that would change meaning or that we cannot fix safely.
    block: List[str] = []
    blocks: List[List[str]] = []
    for line in spaced + [""]:
        if _TABLE_ROW.match(line):
            block.append(line)
        else:
            if block:
                blocks.append(block)
            block = []
    for rows in blocks:
        if len(rows) < 2 or not _TABLE_SEP.match(rows[1]):
            warn("a table has no header separator row ('| --- | --- |' under the first row); it will not render as a table")
            break
    plain = "\n".join(l for l in spaced if not _TABLE_ROW.match(l))
    in_code = re.sub(r"```.*?```", "", plain, flags=re.S)
    if _SLASH_DATE.search(in_code):
        warn("a date like 01/02/2026 is ambiguous; write it as DD.MM.YYYY")
    if _DOTTED_DATE.search(in_code) and _ISO_DATE.search(in_code):
        warn("dates are mixed (DD.MM.YYYY and YYYY-MM-DD); use DD.MM.YYYY in the text")
    if _AMPM.search(in_code):
        warn("use 24-hour times (14:30), not am/pm")
    leftover = _TAG.findall(re.sub(r"`[^`\n]*`", "", in_code))
    if leftover:
        warn("HTML tags are left in the text; use markdown")
    if kind == ACTIVITY:
        if headings:
            warn("an activity description should not have headings; keep long text in a note")
        if len(result_text) > ACTIVITY_DESCRIPTION_MAX:
            warn(f"description is {len(result_text)} characters; keep activities short (up to {ACTIVITY_DESCRIPTION_MAX}) and use a note for detail")
        if any(_TABLE_ROW.match(l) for l in spaced):
            warn("tables belong in notes, not in an activity description")
    elif len(result_text) > 600 and not headings:
        warn("a longer note reads better with ## sections (Goal, What we discussed, Decisions, Next steps)")

    result.text = result_text
    result.fixed = fixed
    result.warnings = warnings
    return result


_UPDATE_HEADING = re.compile(r"^##\s+Update\b", re.IGNORECASE)


def insert_update(content: Optional[str], update: str, on: Optional[date] = None, source: Optional[str] = None) -> str:
    """Put a new update on top of a note: '## Update DD.MM.YYYY' (newest first), then the rest unchanged.

    ``update`` is just the new text; when it already starts with a '## Update ...' heading that heading is kept.
    The optional ``source`` ('Chat with Sam Rivera') becomes the first line under the heading.
    """
    body = (update or "").strip()
    if not body:
        return content or ""
    if _UPDATE_HEADING.match(body):
        block = body
    else:
        day = (on or date.today()).strftime("%d.%m.%Y")
        lines = [f"## Update {day}"]
        if source and source.strip():
            lines.append(f"*{source.strip()}*")
        lines += ["", body]
        block = "\n".join(lines)
    rest = (content or "").strip("\n")
    return f"{block}\n\n{rest}\n" if rest else f"{block}\n"
