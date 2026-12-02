import type { AccountBrief, BriefActivity, BriefOpportunity } from '../../services/api/account-brief.api';

const money = (o: BriefOpportunity) => (o.amount != null ? ` · ${o.currency} ${Math.round(o.amount).toLocaleString('de-DE')}` : '');
const due = (a: BriefActivity) => ` (${a.due ?? 'no date'}${a.overdue ? ', overdue' : ''}${a.who.length ? `, ${a.who.join(', ')}` : ''})`;
const list = (rows: string[], none = '- none') => (rows.length ? rows : [none]);

/** The brief as markdown for pasting into a mail or note. `masked` replaces the account name. */
export function briefToMarkdown(b: AccountBrief, accountName: string = b.account_name): string {
  const f = b.facts;
  const out: string[] = [`# Brief: ${accountName}`, ''];
  if (b.text?.situation) out.push('## Situation', b.text.situation, '');
  out.push('## Last notes', ...list(f.last_notes.map((n) => `- ${n.date ?? ''} ${n.title}${n.excerpt ? `: ${n.excerpt}` : ''}`.replace('-  ', '- '))), '');
  out.push('## We owe', ...list(f.activities.we_owe.map((a) => `- ${a.title}${due(a)}`)), '');
  out.push('## They owe', ...list(f.activities.they_owe.map((a) => `- ${a.title}${due(a)}`)), '');
  out.push(`## Pipeline (stale = not checked for ${f.pipeline.stale_days} days)`,
    ...list(f.pipeline.open.map((o) => `- ${o.title} [${o.stage}]${money(o)}${o.stale ? ' · stale' : ''}`)), '');
  out.push('## People', ...list([...f.people.team.map((p) => `- ${p.name}${p.role ? ` (${p.role})` : ''}`),
    ...f.people.customers.map((c) => `- ${c.name}${c.title ? `, ${c.title}` : ''} (customer)`)]), '');
  if (b.text?.questions.length) out.push('## Questions to ask', ...b.text.questions.map((q, i) => `${i + 1}. ${q}`), '');
  if (b.text?.risks.length) out.push('## Watch-outs', ...b.text.risks.map((r) => `- ${r}`), '');
  return out.join('\n').trim() + '\n';
}
