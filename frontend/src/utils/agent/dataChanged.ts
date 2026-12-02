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

function idsFromResult(result: string | undefined, key: 'note' | 'account'): number[] {
  if (!result) return [];
  try {
    const data = JSON.parse(result);
    const out: number[] = [];
    const entity = data?.[key];
    if (entity && num(entity.id) !== null) out.push(num(entity.id)!);
    if (key === 'account' && data?.note && num(data.note.account_id) !== null) out.push(num(data.note.account_id)!);
    if (key === 'account' && data?.action_item && num(data.action_item.account_id) !== null) out.push(num(data.action_item.account_id)!);
    return out;
  } catch {
    return [];
  }
}

/** What the successful write steps of one assistant turn changed (null when nothing was written). */
export function dataChangeFromSteps(steps: AgentStepLike[]): DataChange | null {
  const writes = steps.filter((s) => s.write && s.ok !== false && !s.declined);
  if (writes.length === 0) return null;
  const kinds = new Set<string>();
  const noteIds = new Set<number>();
  const accountIds = new Set<number>();
  for (const s of writes) {
    const name = s.tool.toLowerCase();
    const kind = KIND_BY_WORD.find(([re]) => re.test(name))?.[1] ?? 'other';
    kinds.add(kind);
    const args = s.arguments ?? {};
    const noteId = num(args.note_id);
    if (noteId !== null) noteIds.add(noteId);
    for (const id of Array.isArray(args.note_ids) ? args.note_ids : []) { const n = num(id); if (n !== null) noteIds.add(n); }
    const accountId = num(args.account_id);
    if (accountId !== null) accountIds.add(accountId);
    idsFromResult(s.result, 'note').forEach((id) => noteIds.add(id));
    idsFromResult(s.result, 'account').forEach((id) => accountIds.add(id));
  }
  return { kinds: [...kinds], noteIds: [...noteIds], accountIds: [...accountIds] };
}
