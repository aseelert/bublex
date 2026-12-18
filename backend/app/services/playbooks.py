"""
Playbooks: the user's own methodology skills, applied to one account
====================================================================

A *skill* is a folder with a ``SKILL.md`` (frontmatter ``name`` and ``description``, then the method in
markdown), as used by Claude and Bob Shell. The configured skill folders are scanned (up to four levels
deep); each skill becomes a playbook button on the account. Running one sends the skill text, what
Bublex knows about the account and the user's request to the local model, which applies the method
to this account. Nothing leaves the machine; the skill files are only read.
"""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, List, Optional

CORE_CHARS = 4000        # the method's core sent to the model: every heading with the start of its section
SECTION_CHARS = 220
ANSWER_TOKENS = 900      # room for a ten-item list with units and roles; the prompt keeps it short


def parse_skill(path: Path) -> Optional[Dict[str, str]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", text, re.S)
    meta, body = (m.group(1), m.group(2)) if m else ("", text)

    def field(key: str) -> str:
        f = re.search(rf'^{key}:\s*"?(.*?)"?\s*$', meta, re.M)
        return f.group(1).strip() if f else ""

    name = field("name") or path.parent.name
    # bublex-form: the input form the playbook wants: "meeting" (default: goal, attendees, topic, notes) or
    # "offering" (one large field for a pasted demo page, one-pager or abstract)
    form = (field("bublex-form") or field("synaptik-form")).lower() or "meeting"  # the old key is still read
    return {"name": name, "description": field("description"), "form": form if form in ("meeting", "offering") else "meeting",
            "body": body.strip(), "path": str(path)}


BUILTIN_SKILLS = Path(__file__).resolve().parent.parent / "starter" / "skills"


def skill_folders(cfg: Dict[str, Any]) -> List[str]:
    """The user's skill folders, then the sales methods Bublex ships (discovery, demo, case for change, buyer
    enablement, business case) unless ``builtin_skills`` is false. A user skill with the same name wins."""
    folders = [str(f) for f in cfg.get("skills_folders") or [] if f]
    if cfg.get("builtin_skills", True) is not False:
        folders.append(str(BUILTIN_SKILLS))
    return folders


def list_skills(folders: List[str]) -> List[Dict[str, str]]:
    """Skills found below the folders, one per name (the first folder wins), sorted by name."""
    seen: Dict[str, Dict[str, str]] = {}
    for folder in folders or []:
        root = Path(folder).expanduser()
        if not root.is_dir():
            continue
        for p in sorted(root.glob("**/SKILL.md")):
            if len(p.relative_to(root).parts) > 5:
                continue
            skill = parse_skill(p)
            if skill and skill["name"] not in seen:
                seen[skill["name"]] = skill
    return sorted(seen.values(), key=lambda s: s["name"])


def condense(body: str, limit: int = CORE_CHARS, per_section: int = SECTION_CHARS) -> str:
    """The core of a long skill: every heading, and the first ``per_section`` characters under it, up to ``limit``.
    A 40k-character skill becomes ~6k, which keeps a local model fast and focused on the steps."""
    if len(body) <= limit:
        return body
    out, total = [], 0
    for part in re.split(r"(?m)^(?=#{1,4} )", body):
        if not part.strip():
            continue
        head, _, rest = part.partition("\n")
        rest = re.sub(r"\s+", " ", rest).strip()
        piece = head.strip() + ("\n" + rest[:per_section] + ("…" if len(rest) > per_section else "") if rest else "")
        if total + len(piece) > limit:
            break
        out.append(piece)
        total += len(piece) + 2
    return "\n\n".join(out)


PLAYBOOK_PROMPT = """You are an experienced pre-sales engineer at {team}. Apply the method below to the account "{account}" and give the {role} what they need now. Today is {today}: a date from today on is upcoming, only a date before today is past.

Rules:
- Use ONLY the account facts below. Name people with their unit and role as given. Never invent names, numbers,
  dates or customer statements; where a fact is missing, write it as an open question to ask.
- The {ROLE}'S INPUT in the request (meeting, attendees, topic, own notes) comes first and outweighs the account facts.
- Never contradict the position the {role} states in the request (e.g. "we propose X instead of Y"): build the answer
  for that position. If the account facts point against it, say so once as a risk to handle, with the fact.
- Attendees are EXACTLY the people listed after "Attendees:" in the request; never add anyone to them. Other people
  may only appear under one heading "Also worth involving?" as suggestions, with the reason. If no attendees are given,
  suggest them under that heading.
- The topic in the request is the subject: build the answer around it and use the facts that concern it.
  The {team} account team are colleagues: never list them as customer attendees or people to invite.
  {team} colleagues (the {team} account team, and anyone labelled "{team} owner", "{team} people", "{team} involved" or "{team} SE"
  in monday.com notes) are never customer contacts, attendees, experts or people to invite on the customer side.
- Names, companies and numbers inside the METHOD (its examples) are illustrations only: never copy them into the answer.
- Give the RESULT of the method for this account, not instructions on how to apply it, and never how to build slides.
  For example a demo method gives the storyline (the result to show first, 2-3 scenes tied to these people and pains,
  who must be in the room); a discovery method gives the questions to ask and who to ask; a business case gives the
  value drivers and what numbers to get from whom.
- At most 220 words: short bullets under 3-4 bold headings. Most useful first. No introduction, no closing remarks.
- Answer in the language of the request (English if there is none).

REQUEST: {request}

=== METHOD: {skill} ===
{method}
=== END OF METHOD ===

=== ACCOUNT FACTS: {account} ===
{facts}
=== END OF ACCOUNT FACTS ==="""


def account_facts(brief: Dict[str, Any], found: Dict[str, Any], contacts: List[Dict[str, str]], wiki_text: str,
                  team: Optional[List[str]] = None) -> str:
    """The account as plain text for a playbook: the people who fit the request first, then what's going on,
    topics, plays, organisation, other contacts and the wiki page."""
    lines: List[str] = []
    fit = []
    for g in found.get("play_groups", []):
        fit.append(f"- Play group {g['play']} / {g['label']} ({g['why']}): {', '.join(g['people'])}")
    managers = found.get("managers", {})
    for p in found.get("people", [])[:15]:
        boss = managers.get(p.get("parent", ""))
        fit.append(f"- {p['name']}: {p['unit']} · {p['title']}" + (f"; reports to {boss['name']} ({boss['unit']})" if boss else ""))
    if fit:
        lines.append("Also worth involving (use for attendees, invitations and owners):")
        lines += fit
    if brief.get("recent"):
        lines.append("Recent customer activities:")
        lines += [f"- {r['date']} {r['type']} ({r['outcome']}): {r['title']}" for r in brief["recent"]]
    if brief.get("next_activities") or brief.get("planned"):
        lines.append("Open and planned:")
        lines += [f"- {a.get('due_date') or 'no date'}: {a['title']}" for a in brief.get("next_activities", [])]
        lines += [f"- {p.get('date') or 'no date'}: {p['title']}" for p in brief.get("planned", [])]
    if brief.get("topics"):
        lines.append("Topics and products that come up most: " + ", ".join(f"{t['topic']} ({t['mentions']})" for t in brief["topics"]))
    for p in brief.get("plays", []):
        lines.append(f"Play {p['play']}: {p['groups']} groups, {p['people']} people" + (f"; actions: {'; '.join(p['actions'])}" if p["actions"] else ""))
    org = brief.get("organisation")
    if org:
        lines.append(f"Organisation: {org['known']} of {org['people']} people known in {org['units']} units.")
        lines += [f"- {u['unit']}: head {u['head']['name'] if u['head'] else 'unknown'}, {u['known']}/{u['people']} known ({', '.join(u['known_names'])})" for u in org["covered"][:6]]
        lines.append("Biggest units with nobody known: " + "; ".join(f"{u['unit']} ({u['people']}, head {u['head']['name'] if u['head'] else 'unknown'})" for u in org["gaps"]))
    if team:
        lines.append("Account team (colleagues, not customers): " + ", ".join(team))
    if contacts:
        lines.append("Other customer contacts (background; name: unit · role):")
        lines += [f"- {c['name']}: {c['title']}" for c in contacts[:12]]
    if found.get("notes"):
        lines.append("Notes matching the request:")
        lines += [f"- {n['title']}: {n['text']}" for n in found["notes"]]
    if found.get("wiki_pages"):
        lines.append("Wiki pages about this request (the reader's own wiki):")
        lines += [f"- {w['title']} ({w['type']}): {w['text']}" for w in found["wiki_pages"]]
    if found.get("wiki_passages"):
        lines.append("More wiki passages close to this request (page, date: passage):")
        lines += [f"- {w['title']}, {w['modified']}: {w['text']}" for w in found["wiki_passages"]]
    if found.get("documents"):
        lines.append("The reader's documents about this request (title, date: passage):")
        lines += [f"- {d['title']}, {d['modified']}: {d['text']}" for d in found["documents"]]
    if wiki_text:
        lines.append("Wiki page of the account:\n" + wiki_text[:1500])
    return "\n".join(lines) or "(no facts recorded for this account yet)"


def reader(cfg: Optional[Dict[str, Any]] = None) -> Dict[str, str]:
    """Who reads the answers, from the settings (``ask.team``, ``ask.role``), for the prompts: team "your company" and role
    "seller" unless set otherwise."""
    ask = (cfg or {}).get("ask") or {}
    team, role = (ask.get("team") or "your company").strip(), (ask.get("role") or "seller").strip()
    from datetime import date

    return {"team": team, "role": role, "ROLE": role.upper(), "reader": f"{'an' if role[:1].lower() in 'aeiou' else 'a'} {role} at {team}",
            "today": date.today().isoformat()}  # local date: the model cannot know it


def build_prompt(skill: Dict[str, str], account_name: str, request: str, facts: str, cfg: Optional[Dict[str, Any]] = None) -> str:
    return PLAYBOOK_PROMPT.format(account=account_name, request=(request or "").strip() or f"Apply {skill['name']} to this account now.",
                                  skill=skill["name"], method=condense(skill["body"]), facts=facts, **reader(cfg))


class ModelUnavailable(RuntimeError):
    """The local model could not be reached or did not answer in time."""


def generate(prompt: str, max_tokens: int = ANSWER_TOKENS, feature: str = "playbooks") -> str:
    """One call to the local model with a capped answer length (Bublex's model and Ollama settings).
    Raises ModelUnavailable when Ollama is down or slow, or when the model answers nothing twice; anything else is a
    bug and is raised as is.

    ``think: false`` keeps a reasoning model (for example gemma4) from spending the whole answer budget on hidden
    thinking, which left an empty answer: the limit counts thinking tokens too. If the answer is empty anyway, the
    call is repeated once."""
    import httpx

    from app.services import ai_activity, text_generation
    from app.services.ollama_service import OllamaService

    route = text_generation.resolve(feature)
    if route.provider is not None:  # routed to Claude, ChatGPT or Bob (Settings → AI → Models per feature)
        try:
            return text_generation.complete(prompt, feature=feature)
        except text_generation.TextGenerationError as exc:
            raise ModelUnavailable(str(exc)[:300]) from exc

    svc = OllamaService()
    if route.model:
        svc.model = route.model
    num_ctx = min(131072, ((int(len(prompt) / 3.5) + max_tokens + 1024 + 2047) // 2048) * 2048)  # fits prompt + answer
    payload = {"model": svc.model, "prompt": prompt, "stream": False, "think": False,
               "options": {"num_ctx": max(num_ctx, 8192), "num_predict": max_tokens}}
    try:
        with ai_activity.track("generate", feature=feature, provider="Ollama", model=svc.model) as activity:
            for _ in range(2):
                r = svc._post("/api/generate", payload, stop=activity.event)  # a stop closes the connection
                r.raise_for_status()
                answer = (r.json().get("response") or "").strip()
                if answer:
                    return answer
    except httpx.HTTPError as exc:
        raise ModelUnavailable(str(exc)[:200]) from exc
    raise ModelUnavailable("the model returned an empty answer twice; try again or choose another model in Settings → AI")
