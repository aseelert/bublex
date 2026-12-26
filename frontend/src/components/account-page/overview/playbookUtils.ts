export interface PlaybookInput {
  goal: string;
  attendees: { name: string; title?: string | null }[];
  topic: string;
  notes: string;
  /** "offering": the notes are a pasted offering (demo page, one-pager), not what the seller knows. */
  form?: 'meeting' | 'offering';
}

/** The seller's input as the request text the playbook gets first. Empty parts are left out. */
export function composeRequest(i: PlaybookInput): string {
  const parts = [];
  if (i.goal.trim()) parts.push(`Meeting / goal: ${i.goal.trim()}`);
  if (i.attendees.length) parts.push(`Attendees: ${i.attendees.map((a) => (a.title ? `${a.name} (${a.title})` : a.name)).join('; ')}`);
  if (i.topic.trim()) parts.push(`Topic / product: ${i.topic.trim()}`);
  if (i.notes.trim()) parts.push(`${i.form === 'offering' ? 'Offering' : 'What I know'}: ${i.notes.trim()}`);
  return parts.join('\n');
}

/** What each known playbook gives back for the account, shown on its button. */
export const PLAYBOOK_RESULT: Record<string, string> = {
  'great-demo': 'demo storyline',
  'doing-discovery': 'questions to ask',
  'presales-meeting-prep': 'meeting plan',
  'value-business-case': 'value drivers',
  'case-for-change': 'why change now',
  'buyer-enablement': 'buying group',
  'who-to-propose': 'who and how',
};

/** "presales-meeting-prep" -> "Presales meeting prep". */
export function playbookLabel(name: string): string {
  const s = name.replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Follow-ups suggested one after the other in the empty question field (Tab takes the one shown). */
export const FOLLOW_UPS = ['Make it a 5-slide outline', 'Who must be in the room?', 'Focus on the next step and who owns it'];

/** Example questions shown as one-click chips; the first topic of the account is filled in when there is one. */
export function exampleQuestions(topic?: string): string[] {
  const t = topic ?? 'this product';
  return [
    `Who is responsible for ${t}?`,
    'Who can I invite to the next webinar?',
    `Who is working with ${t}?`,
    'What is open right now and who owns it?',
  ];
}
