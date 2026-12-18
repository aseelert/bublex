"""
Bob Shell (Bob Shell) as an assistant provider
============================================

Bob is a command line agent, not an API: the assistant runs ``bob run`` (headless) and reads its event stream.
Bob brings its own tools, so what the chat can do depends on its MCP servers.

How Bublex fits in
--------------------
* A **managed workspace** (``~/.bublex/bob-workspace``, ``BUBLEX_BOB_WORKSPACE`` overrides) holds
  ``.bob/mcp.json`` with a ``bublex`` entry that overrides the one in the user's global Bob config
  (workspace scope wins). It points at this backend's ``/mcp`` with the MCP token, auto-approves the selected
  *read* tools and **disables every other Bublex tool**: Bob can look things up but cannot write.
  Changes are proposed by Bob in a ``bublex-change`` block and executed by Bublex after the user confirmed
  the review card, exactly like the other models. The user's global Bob config is never touched.
* The user's other Bob MCP servers stay enabled (the user chose that); their tools run without the review card.
* Bob's own file, shell and browser tools are switched off (``--disable-tool-groups``): only MCP remains.
* The API key lives in ``~/.bublex/agent_providers.json`` (see agent_providers) and is handed to Bob through the
  ``BOBSHELL_API_KEY`` environment variable of the child process; it is scrubbed from everything returned.
* ``--accept-license`` is never passed: the license has to be accepted in Bob itself.

Connection checks use ``_run``. Live chat turns use ``_live_turn`` for progress and cancellation.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from queue import Empty, Queue
from threading import Event, Thread
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from app import branding

logger = logging.getLogger(__name__)

SERVER_NAME = "bublex"
TOOL_PREFIX = f"mcp__{SERVER_NAME}__"
EXTRA_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "~/.local/bin", "~/.npm-global/bin"]
DISABLED_GROUPS = "read,edit,execute,browser,skill,todo,artifact,subagent,mode"  # everything except mcp (an unknown group name makes Bob hang)
MAX_TURNS = 10
MAX_COST = 5  # Bob's own cost unit; stops a runaway task
TURN_TIMEOUT = 240
CHECK_TIMEOUT = 120
RESULT_LIMIT = 12000
HISTORY_LIMIT = 16000  # characters of earlier conversation sent along
_NOISE = ("ExperimentalWarning", "--trace-warnings")
_CHANGE_BLOCK = re.compile(r"```(?:bublex|synaptik)-change[ \t]*\n(.*?)\n?```", re.DOTALL)  # the old fence is still read


class BobError(Exception):
    """A failure with a message that tells the user what to do."""


# --------------------------------------------------------------------------- locating and running Bob


def workspace_dir() -> Path:
    return Path(branding.env("BOB_WORKSPACE") or branding.data_path("bob-workspace")).expanduser()


def find_bob() -> Optional[str]:
    found = shutil.which("bob")
    if found:
        return found
    for directory in EXTRA_DIRS:
        candidate = Path(directory).expanduser() / "bob"
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def _clean(text: str) -> str:
    return "\n".join(line for line in (text or "").splitlines() if not any(n in line for n in _NOISE))


def _run(args: List[str], *, api_key: Optional[str] = None, cwd: Optional[Path] = None, timeout: int = 60) -> Tuple[int, str, str]:
    """Run ``bob <args>``; returns (returncode, stdout, stderr) with the key scrubbed. Never raises for a failing bob."""
    binary = find_bob()
    if not binary:
        raise BobError("Bob Shell is not installed (the `bob` command was not found).")
    env = {k: v for k, v in os.environ.items() if k not in ("BOBSHELL_API_KEY", "BOB_API_KEY")}
    if api_key:
        env["BOBSHELL_API_KEY"] = api_key
    try:
        proc = subprocess.run([binary, *args], capture_output=True, text=True, timeout=timeout, cwd=str(cwd) if cwd else None,
                              env=env, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired as exc:
        raise BobError(f"Bob did not answer within {timeout} seconds.") from exc
    except OSError as exc:
        raise BobError(f"Bob could not be started: {exc}") from exc
    out, err = proc.stdout or "", _clean(proc.stderr or "")
    if api_key:
        out, err = out.replace(api_key, "<key>"), err.replace(api_key, "<key>")
    return proc.returncode, out, err


def version() -> Optional[str]:
    try:
        rc, out, _ = _run(["--version"], timeout=30)
    except BobError:
        return None
    lines = [line.strip() for line in _clean(out).splitlines() if line.strip()]
    return lines[0] if lines and rc == 0 else None


def _safe_target(target: str) -> str:
    """A server's address for display: no query string, and for a command only the command itself (arguments can hold secrets)."""
    target = target.strip()
    if re.match(r"https?://", target):
        return target.split("?", 1)[0]
    return target.split(" ", 1)[0]


def list_mcp() -> List[Dict[str, Any]]:
    """Bob's MCP servers as ``bob mcp list`` reports them (global and the managed workspace): name, target, enabled, transport, scope."""
    try:
        _, out, _ = _run(["mcp", "list"], cwd=workspace_dir() if workspace_dir().is_dir() else None, timeout=30)
    except BobError:
        return []
    servers = []
    for line in _clean(out).splitlines():
        parts = [p.strip() for p in line.split(" | ")]
        if len(parts) < 4 or ": " not in parts[0]:
            continue
        name, _, target = parts[0].partition(": ")
        servers.append({"name": name, "target": _safe_target(target), "enabled": parts[1] == "enabled", "transport": parts[2], "scope": parts[3]})
    return servers


# --------------------------------------------------------------------------- the managed workspace


def write_workspace(token: str, port: str, allow: List[str], every_tool: List[str]) -> Path:
    """Write the ``bublex`` override: read tools allowed, everything else disabled. Returns the file path."""
    config = {"mcpServers": {SERVER_NAME: {
        "type": "streamable-http",
        "url": f"http://localhost:{port}/mcp",
        "headers": {"Authorization": f"Bearer {token}"},
        "alwaysAllow": sorted(allow),
        "disabledTools": sorted(set(every_tool) - set(allow)),
    }}}
    folder = workspace_dir() / ".bob"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "mcp.json"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(config, indent=2), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(path)
    return path


def workspace_summary() -> Dict[str, Any]:
    """What the managed workspace currently allows (never the token)."""
    path = workspace_dir() / ".bob" / "mcp.json"
    try:
        entry = json.loads(path.read_text(encoding="utf-8"))["mcpServers"][SERVER_NAME]
    except (OSError, ValueError, KeyError, TypeError):
        return {"installed": False, "allowed": 0, "disabled": 0, "url": None, "path": str(path)}
    return {"installed": True, "allowed": len(entry.get("alwaysAllow") or []), "disabled": len(entry.get("disabledTools") or []),
            "url": entry.get("url"), "path": str(path)}


# --------------------------------------------------------------------------- the prompt


def _describe_params(schema: Dict[str, Any]) -> str:
    required = set(schema.get("required") or [])
    parts = []
    for name, prop in (schema.get("properties") or {}).items():
        kind = prop.get("type", "any")
        if kind == "array":
            kind = f"list[{(prop.get('items') or {}).get('type', 'any')}]"
        if prop.get("enum"):
            kind = "|".join(str(v) for v in prop["enum"])
        parts.append(f"{name}:{kind}{'*' if name in required else ''}")
    return ", ".join(parts)


def describe_changes(write_specs: List[Dict[str, Any]]) -> str:
    """The write tools Bob may propose, with their argument names (Bob cannot see them: they are disabled for it)."""
    lines = []
    for spec in write_specs:
        description = (spec.get("description") or "").split(".")[0][:140]
        lines.append(f"- {spec['name']}({_describe_params(spec.get('schema') or {})})  {description}")
    return "\n".join(lines)


def build_prompt(system: str, transcript: List[Dict[str, Any]], write_specs: List[Dict[str, Any]], allow_changes: bool) -> str:
    rules = (
        "You are connected to Bublex through MCP tools (names start with bublex_). You can READ with them but you cannot "
        "change data: the tools that write are switched off for you.\n"
    )
    if allow_changes and write_specs:
        rules += (
            "To create or change something, finish your answer with one block per change, exactly in this form:\n"
            "```bublex-change\n{\"tool\": \"bublex_create_note\", \"arguments\": {\"account_id\": 2, \"title\": \"...\"}}\n```\n"
            "Use only these tools and their argument names (* = required, ids come from your lookups):\n"
            f"{describe_changes(write_specs)}\n"
            "The user reviews and confirms every block. Say what you propose; never say it is already done.\n"
        )
    else:
        rules += "Do not propose any change in this answer; only answer in text.\n"

    history, size = [], 0
    for item in reversed(transcript):
        if item["role"] == "tool":
            text = f"[Result of {item.get('name', 'a change')}: {str(item.get('content', ''))[:1500]}]"
            who = "Bublex"
        else:
            text = str(item.get("content") or "")
            who = "User" if item["role"] == "user" else "Assistant"
            for call in item.get("tool_calls") or []:
                text += f"\n[Proposed {call['name']} {json.dumps(call['arguments'], ensure_ascii=False)}]"
        if not text.strip():
            continue
        size += len(text)
        if size > HISTORY_LIMIT and history:
            break
        history.append(f"{who}: {text}")
    history.reverse()
    return f"{system}\n\n{rules}\nConversation so far:\n" + "\n\n".join(history) + "\n\nAnswer the last user message now."


def parse_proposals(text: str, allowed: List[str]) -> Tuple[str, List[Dict[str, Any]], List[str]]:
    """(text without the blocks, proposed calls, problems). A block that is not valid, or names a tool that is not allowed, is dropped."""
    calls: List[Dict[str, Any]] = []
    problems: List[str] = []
    for raw in _CHANGE_BLOCK.findall(text or ""):
        try:
            data = json.loads(raw)
            name, args = branding.canonical_tool_name(data["tool"]), data.get("arguments") or {}
            if not isinstance(args, dict):
                raise ValueError("arguments must be an object")
        except (ValueError, KeyError, TypeError):
            problems.append("A proposed change could not be read and was skipped.")
            continue
        if name not in allowed:
            problems.append(f"{name} is not one of the tools you allowed for changes; skipped.")
            continue
        calls.append({"id": f"call_{uuid.uuid4().hex[:8]}", "name": name, "arguments": args})
    clean = _CHANGE_BLOCK.sub("", text or "").strip()
    return clean, calls, problems


# --------------------------------------------------------------------------- reading Bob's stream


def parse_stream(stdout: str | Iterable[str], write_kind: Any = None, on_step: Optional[Callable] = None) -> Dict[str, Any]:
    """Events of ``--format stream-json`` -> {text, steps, cost, status, error}. ``write_kind(name)`` says if a Bublex tool changes data."""
    steps: List[Dict[str, Any]] = []
    by_id: Dict[str, int] = {}
    text_parts: List[str] = []
    cost: Optional[float] = None
    status, error = "unknown", None
    for line in stdout.splitlines() if isinstance(stdout, str) else stdout:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        kind = event.get("type")
        if kind == "tool_use":
            args = event.get("parameters")
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    args = {"input": args}
            name = str(event.get("tool_name", ""))
            changes = bool(write_kind and name.startswith(TOOL_PREFIX) and write_kind(name[len(TOOL_PREFIX):]))
            step = {"tool": name, "arguments": args if isinstance(args, dict) else {}, "ok": True, "write": changes, "result": ""}
            index = len(steps)
            steps.append(step)
            by_id[str(event.get("tool_id"))] = index
            if on_step:
                on_step(index, {**step, "running": True, "ok": False})
            text_parts = []  # what Bob said before a tool call is thinking aloud, not the answer
        elif kind == "tool_result":
            index = by_id.get(str(event.get("tool_id")))
            if index is not None:
                step = steps[index]
                step["ok"] = event.get("status") == "success"
                step["result"] = str(event.get("output", ""))[:RESULT_LIMIT]
                if on_step:
                    on_step(index, dict(step))
        elif kind == "message" and event.get("role") == "assistant":
            text_parts.append(str(event.get("content", "")))
        elif kind == "result":
            status = str(event.get("status", "unknown"))
            stats = event.get("stats") or {}
            if isinstance(stats, dict) and isinstance(stats.get("session_costs"), (int, float)):
                cost = float(stats["session_costs"])
            if status != "success":
                error = str(event.get("message") or event.get("error") or status)
        elif kind == "error":
            error = str(event.get("message") or event.get("error") or "Bob reported an error")
    return {"text": "".join(text_parts).strip(), "steps": steps, "cost": cost, "status": status, "error": error}


def friendly_error(stderr: str) -> str:
    """The reason a Bob run failed, in words the user can act on."""
    low = stderr.lower()
    if "invalid or expired api key" in low:
        return "Bob rejected the API key (invalid or expired). Import a new key."
    if "api key is required" in low:
        return "No API key was given to Bob. Import the key first."
    if "license" in low:
        return "The license for Bob Shell is not accepted yet. Open `bob` once in a terminal and accept it."
    first = next((line.strip() for line in stderr.splitlines() if line.strip()), "")
    return first[:300] or "Bob failed without a message."


# --------------------------------------------------------------------------- running a chat turn and the check


def _base_args(fmt: str, max_turns: int) -> List[str]:
    return ["run", "--format", fmt, "--trust", "--max-turns", str(max_turns), "--max-cost", str(MAX_COST),
            "--workspace", str(workspace_dir()), "--disable-tool-groups", DISABLED_GROUPS]


def _live_turn(api_key: str, args: List[str], write_kind: Any, on_step: Callable, stop: Event) -> Tuple[int, Dict[str, Any], str]:
    binary = find_bob()
    if not binary:
        raise BobError("Bob Shell is not installed (the `bob` command was not found).")
    env = {k: v for k, v in os.environ.items() if k != "BOB_API_KEY"}
    env["BOBSHELL_API_KEY"] = api_key
    with tempfile.TemporaryFile(mode="w+t", encoding="utf-8") as stderr:
        try:
            proc = subprocess.Popen([binary, *args], cwd=workspace_dir(), env=env, stdin=subprocess.DEVNULL, start_new_session=os.name == "posix",
                                    stdout=subprocess.PIPE, stderr=stderr, text=True, errors="replace")
        except OSError as exc:
            raise BobError(f"Bob could not be started: {exc}") from exc
        output: Queue = Queue()
        deadline = time.monotonic() + TURN_TIMEOUT

        def pump_stdout() -> None:
            try:
                for line in proc.stdout:
                    output.put(line.replace(api_key, "<key>") if api_key else line)
            finally:
                output.put(None)

        def lines() -> Iterable[str]:
            while not stop.is_set():
                if time.monotonic() >= deadline:
                    raise BobError(f"Bob did not answer within {TURN_TIMEOUT} seconds.")
                try:
                    line = output.get(timeout=0.1)
                except Empty:
                    continue
                if line is None:
                    return
                yield line

        reader = Thread(target=pump_stdout, daemon=True)
        reader.start()
        completed = False
        try:
            parsed = parse_stream(lines(), write_kind, on_step)
            while not stop.is_set():
                try:
                    proc.wait(timeout=0.1)
                    completed = True
                    break
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= deadline:
                        raise BobError(f"Bob did not answer within {TURN_TIMEOUT} seconds.")
        finally:
            if not completed:
                try:
                    if os.name == "posix":
                        os.killpg(proc.pid, signal.SIGKILL)
                    elif proc.poll() is None:
                        proc.kill()
                except ProcessLookupError:
                    pass
                proc.wait()
            reader.join()
            proc.stdout.close()
        stderr.seek(0)
        err = _clean(stderr.read())
    return proc.returncode, parsed, err.replace(api_key, "<key>") if api_key else err


def run_turn(api_key: str, prompt: str, write_kind: Any = None, *, on_step: Optional[Callable] = None, stop: Optional[Event] = None) -> Dict[str, Any]:
    """One chat turn through ``bob run``. Raises BobError with a user-facing message when Bob fails."""
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: Bob is not started
    workspace_dir().mkdir(parents=True, exist_ok=True)
    args = [*_base_args("stream-json", MAX_TURNS), prompt]
    if stop is not None:  # a run the user can stop: the process is killed when the flag is set
        rc, parsed, err = _live_turn(api_key, args, write_kind, on_step, stop)
        if stop.is_set():
            return parsed
    else:
        rc, out, err = _run(args, api_key=api_key, cwd=workspace_dir(), timeout=TURN_TIMEOUT)
        parsed = parse_stream(out, write_kind)
    if rc != 0 or parsed["error"]:
        raise BobError(friendly_error(err) if err.strip() else (parsed["error"] or "Bob failed."))
    return parsed


def _days_left(expires_at: Optional[str]) -> Optional[int]:
    if not expires_at:
        return None
    try:
        when = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (when - datetime.now(timezone.utc)).days


def status(provider: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Cheap checks (no model request, no cost): installed, version, key stored and when it expires, MCP servers, workspace."""
    path = find_bob()
    expires_at = (provider or {}).get("expires_at")
    days = _days_left(expires_at)
    return {
        "installed": bool(path), "path": path, "version": version() if path else None,
        "has_key": bool((provider or {}).get("api_key")), "expires_at": expires_at, "days_left": days,
        "key_expired": days is not None and days < 0,
        "mcp_servers": list_mcp() if path else [], "workspace": workspace_summary(),
    }


def check(provider: Optional[Dict[str, Any]], write_kind: Any = None) -> Dict[str, Any]:
    """The full check, one short Bob run (costs a little): Bob installed, key accepted, Bublex MCP answers, other servers listed."""
    info = status(provider)
    items: List[Dict[str, Any]] = []

    def add(key: str, label: str, ok: Optional[bool], detail: str) -> None:
        items.append({"id": key, "label": label, "ok": ok, "detail": detail})

    add("installed", "Bob Shell installed", info["installed"],
        f"{info['path']} · {info['version']}" if info["installed"] else "The `bob` command was not found. Install Bob Shell first.")
    if info["has_key"]:
        detail = "A key is stored."
        if info["expires_at"]:
            detail += f" Expires {info['expires_at'][:10]}" + (f" ({info['days_left']} days left)." if info["days_left"] is not None and info["days_left"] >= 0 else " (expired).")
        add("key_stored", "API key stored", not info["key_expired"], detail)
    else:
        add("key_stored", "API key stored", False, "No key yet. Import the key file or paste the key.")
    ws = info["workspace"]
    add("mcp_installed", "Bublex MCP installed in Bob", ws["installed"],
        f"{ws['allowed']} read tools allowed, {ws['disabled']} others disabled (Bob cannot write; changes go through the review card)." if ws["installed"]
        else "Not installed yet. Click Install / refresh.")
    others = [s for s in info["mcp_servers"] if s["name"] != SERVER_NAME]
    add("other_mcps", "Your other Bob MCP servers", True,
        ", ".join(f"{s['name']} ({'on' if s['enabled'] else 'off'})" for s in others) or "None configured. Bob only has Bublex.")

    if info["installed"] and info["has_key"] and ws["installed"] and not info["key_expired"]:
        prompt = "Call the tool bublex_find with the query \"a\", then answer with only the word OK."
        try:
            rc, out, err = _run([*_base_args("stream-json", 3), prompt], api_key=provider["api_key"], cwd=workspace_dir(), timeout=CHECK_TIMEOUT)
            parsed = parse_stream(out, write_kind)
            if rc != 0 or parsed["error"]:
                add("key_works", "API key accepted by Bob", False, friendly_error(err or parsed["error"] or ""))
                add("mcp_live", "Bublex MCP answers Bob", None, "Not checked.")
            else:
                spent = f" (cost {parsed['cost']:.2f})" if parsed["cost"] is not None else ""
                add("key_works", "API key accepted by Bob", True, f"Bob answered{spent}.")
                used = [s for s in parsed["steps"] if s["tool"].startswith(TOOL_PREFIX)]
                if used and all(s["ok"] for s in used):
                    add("mcp_live", "Bublex MCP answers Bob", True, used[0]["tool"][len(TOOL_PREFIX):] + " returned a result.")
                elif used:
                    add("mcp_live", "Bublex MCP answers Bob", False, (used[0]["result"] or "The tool call failed.")[:200])
                else:
                    add("mcp_live", "Bublex MCP answers Bob", False,
                        "Bob did not call the Bublex tool. Click Install / refresh, then check again.")
        except BobError as exc:
            add("key_works", "API key accepted by Bob", False, str(exc))
            add("mcp_live", "Bublex MCP answers Bob", None, "Not checked.")
    else:
        add("key_works", "API key accepted by Bob", None, "Not checked: finish the steps above first.")
        add("mcp_live", "Bublex MCP answers Bob", None, "Not checked.")
    return {"ok": all(i["ok"] is not False for i in items) and all(i["ok"] for i in items if i["id"] in ("key_works", "mcp_live")), "items": items}
