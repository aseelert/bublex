import { Link } from 'react-router-dom';
import type { NewsItem, OverviewPlay, PlayStatus } from '../../../services/api';
import { plural } from '../../personal-sources/shared';
import { NewsLines } from './NewsList';

/** The playbook a play is prepared with: discovery while the customer has not raised it, a demo once they have. */
const isBubble = () => typeof document !== 'undefined' && document.documentElement.dataset.layout === 'bubble';

export function prepareSkill(play: OverviewPlay, skills: string[]): string | null {
  const order = play.raised ? ['great-demo', 'case-for-change', 'doing-discovery'] : ['doing-discovery', 'case-for-change', 'great-demo'];
  return order.find((s) => skills.includes(s)) ?? null;
}

/**
 * The plays of one account. A play from the user's plays file shows its groups and actions; a play Bublex ships
 * shows how it fits this account: the notes that mention it, the contacts whose job title fits each buying-group
 * role (a missing role says so) and the next step. Plays the customer already talks about come first.
 */
export default function PlaysList({ accountId, plays, news, skills = [], onPrepare }: {
  accountId: number;
  plays: OverviewPlay[];
  news?: Record<string, NewsItem[]>;
  /** The playbooks offered on this account. */
  skills?: string[];
  /** Opens a playbook for a play. */
  onPrepare?: (skill: string, play: OverviewPlay) => void;
}) {
  if (plays.length === 0) {
    return <p className="text-sm text-apple-gray-500">No plays: the plays file in Settings → My sources is empty.</p>;
  }
  return (
    <ul className="space-y-3 text-sm">
      {plays.map((p) => {
        const playNews = news?.[p.play] ?? [];
        return (
          <li key={p.play} data-testid="play" className="bx-play">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium text-apple-gray-900" title={p.trigger ?? undefined}>{p.play}</span>
              {p.status && <StatusChip status={p.status} />}
            </div>
            {p.groups > 0 ? (
              <div className="text-apple-gray-500">{plural(p.groups, 'group')} · {plural(p.people, 'person', 'people')}</div>
            ) : (
              <PlayFit accountId={accountId} play={p} />
            )}
            {onPrepare && (() => {
              const skill = prepareSkill(p, skills);
              return skill && (
                <button type="button" onClick={() => onPrepare(skill, p)}
                  className="mt-1 text-xs text-primary hover:underline" title={`Open the ${skill} playbook for this play`}>
                  {skill === 'great-demo' ? 'Plan the demo' : skill === 'doing-discovery' ? 'Prepare discovery' : 'Make the case for change'} →
                </button>
              );
            })()}
            {p.actions.map((a) => <div key={a} className="text-apple-gray-700">→ {a}</div>)}
            {playNews.length > 0 && (
              <ul className="mt-1 ml-3 pl-2 border-l-2 border-apple-gray-100 space-y-1">
                <NewsLines items={playNews} limit={2} />
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PlayFit({ accountId, play }: { accountId: number; play: OverviewPlay }) {
  const roles = play.roles ?? [];
  return (
    <div className="space-y-0.5">
      {play.raised ? (
        <div className="bx-play-ev text-apple-gray-500">
          In {plural(play.mentions ?? 0, 'note')}:{' '}
          {(play.evidence ?? []).slice(0, 2).map((e, i) => (
            <span key={e.note_id}>
              {i > 0 && ', '}
              <Link to={`/?account=${accountId}&note=${e.note_id}`} className="text-primary hover:underline" title={e.matched.join(', ')}>{e.title}</Link>
            </span>
          ))}
        </div>
      ) : (
        <div className="text-apple-gray-500">Not raised with this customer yet{play.trigger ? `. Fits when: ${play.trigger}` : ''}</div>
      )}
      {isBubble() ? (roles.length > 0 || (play.in_notes?.length ?? 0) > 0) && (
        <details className="bx-play-more text-xs text-apple-gray-600">
          <summary>Buying group and notes</summary>
      {roles.length > 0 && (
        <div className="text-xs text-apple-gray-600">
          {roles.map((r, i) => (
            <span key={r.role}>
              {i > 0 && ' · '}
              {r.role}:{' '}
              {r.people.length > 0
                ? r.people.map((x) => x.name).join(', ')
                : <span className="text-apple-gray-400">nobody known</span>}
            </span>
          ))}
        </div>
      )}
      {(play.in_notes?.length ?? 0) > 0 && (
        <div className="text-xs text-apple-gray-600">In these notes: {play.in_notes!.map((x) => x.name).join(', ')}</div>
      )}
        </details>
      ) : (<>
      {roles.length > 0 && (
        <div className="text-xs text-apple-gray-600">
          {roles.map((r, i) => (
            <span key={r.role}>
              {i > 0 && ' · '}
              {r.role}:{' '}
              {r.people.length > 0
                ? r.people.map((x) => x.name).join(', ')
                : <span className="text-apple-gray-400">nobody known</span>}
            </span>
          ))}
        </div>
      )}
      {(play.in_notes?.length ?? 0) > 0 && (
        <div className="text-xs text-apple-gray-600">In these notes: {play.in_notes!.map((x) => x.name).join(', ')}</div>
      )}
      </>)}
      {play.next_step && <div className="text-apple-gray-700">→ {play.next_step}</div>}
      {(play.discovery?.length ?? 0) > 0 && (
        <details className="text-xs text-apple-gray-600">
          <summary className="cursor-pointer text-apple-gray-500">Questions to ask</summary>
          <ul className="list-disc ml-4 mt-0.5">
            {play.discovery!.map((q) => <li key={q}>{q}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

const CHIP: Record<PlayStatus['kind'], string> = {
  advanced: 'bg-green-50 text-green-700 border-green-200',
  early: 'bg-blue-50 text-blue-700 border-blue-200',
  // talked about with the customer but no opportunity: the one to act on
  gap: 'bg-red-50 text-red-700 border-red-300 border-dashed',
  not_raised: 'bg-apple-gray-50 text-apple-gray-500 border-apple-gray-200',
};

/** Where the play stands: an open opportunity (and its stage), talked about without one, or not raised. */
export function StatusChip({ status }: { status: PlayStatus }) {
  const cls = `inline-block px-1.5 py-0.5 rounded border text-xs ${CHIP[status.kind]}`;
  const title = status.opportunity ? status.opportunity.title : status.kind === 'gap' ? 'The customer talks about it, but no open opportunity names it' : undefined;
  return status.opportunity && /^https?:\/\//.test(status.opportunity.link)
    ? <a href={status.opportunity.link} target="_blank" rel="noopener noreferrer" className={`${cls} hover:underline`} title={title} data-testid="play-status">{status.label}</a>
    : <span className={cls} title={title} data-testid="play-status">{status.label}</span>;
}
