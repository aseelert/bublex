import { useEffect, useRef } from 'react';

/**
 * After the assistant (My AI Bubbler) wrote something through its tools, the open pages refresh
 * at once: AgentChat announces `bublex:data-changed` with what changed, MainPage reloads the open
 * note, the notes list and the account. This module works out the change from the tool steps.
 */
export interface AgentStepLike {
  tool: string;
  arguments?: Record<string, unknown>;
  ok?: boolean;
  write?: boolean;
  declined?: boolean;
  running?: boolean;
  result?: string;
}

export interface DataChange {
  /** Kinds touched: note, activity, opportunity, account, person, customer, other. */
  kinds: string[];
  noteIds: number[];
  accountIds: number[];
}

export const DATA_CHANGED_EVENT = 'bublex:data-changed';

const KIND_BY_WORD: Array<[RegExp, string]> = [
  [/note/, 'note'],
  [/action_item|activity|activities/, 'activity'],
  [/opportunit/, 'opportunity'],
  [/account/, 'account'],
  [/person|people|team/, 'person'],
  [/customer/, 'customer'],
];

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

/** What the successful write steps of one assistant turn changed (null when nothing was written). */
export function dataChangeFromSteps(steps: AgentStepLike[]): DataChange | null {
  const kinds = new Set<string>();
  const noteIds = new Set<number>();
  const accountIds = new Set<number>();
  const addIds = (set: Set<number>, values: unknown[]) => {
    for (const value of values) {
      const id = num(value);
      if (id !== null) set.add(id);
    }
  };
  for (const s of steps) {
    if (!s.write || !s.ok || s.declined || s.running) continue;
    let data;
    try { data = JSON.parse(s.result ?? 'null'); } catch { data = null; }
    if (data?.changed === false || data?.created === false || data?.dry_run === true) continue;
    const name = s.tool.toLowerCase();
    const args = s.arguments ?? {};
    const kind = name === 'bublex_archive' || name === 'bublex_restore'
      ? String(args.kind ?? data?.kind ?? 'other')
      : KIND_BY_WORD.find(([re]) => re.test(name))?.[1] ?? 'other';
    kinds.add(kind);
    const link = data?.link;
    addIds(noteIds, [
      args.note_id, args.under_note_id, args.source_note_id, args.target_note_id,
      data?.note?.id, data?.note_id, data?.previous_under_note_id, link?.source_note_id, link?.target_note_id,
      ...(Array.isArray(args.note_ids) ? args.note_ids : []),
      ...(Array.isArray(data?.action_item?.note_ids) ? data.action_item.note_ids : []),
    ]);
    addIds(accountIds, [args.account_id, data?.kind === 'account' ? data.id : undefined, data?.account_id, data?.account?.id, data?.note?.account_id,
      data?.action_item?.account_id, data?.opportunity?.account_id]);
  }
  return kinds.size ? { kinds: [...kinds], noteIds: [...noteIds], accountIds: [...accountIds] } : null;
}

/** Refresh open surfaces after a write. Coalesce successive commits in a stack or other batch. */
export function useAgentDataChanged(onChange: (change: DataChange) => void): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    let timer: number | undefined;
    let changes: DataChange[] = [];
    const listener = (event: Event) => {
      const change = (event as CustomEvent<DataChange>).detail;
      if (!change) return;
      changes.push(change);
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        const batch = changes;
        changes = [];
        timer = undefined;
        handler.current({
          kinds: [...new Set(batch.flatMap((item) => item.kinds))],
          noteIds: [...new Set(batch.flatMap((item) => item.noteIds))],
          accountIds: [...new Set(batch.flatMap((item) => item.accountIds))],
        });
      }, 120);
    };
    window.addEventListener(DATA_CHANGED_EVENT, listener);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, listener);
      window.clearTimeout(timer);
    };
  }, []);
}
