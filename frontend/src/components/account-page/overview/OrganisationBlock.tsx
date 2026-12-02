import { useState } from 'react';
import { Network } from 'lucide-react';
import type { AccountOverview } from '../../../services/api';
import { Block } from './Block';
import { plural } from '../../personal-sources/shared';

type Organisation = NonNullable<AccountOverview['organisation']>;

/** Units where the seller knows people, and the biggest units without a contact (one click asks who leads them). */
export default function OrganisationBlock({ organisation, onAsk, compact = false }: {
  organisation: Organisation;
  onAsk: (question: string) => void;
  /** Hub tab: open, five rows first and "Show all (n)". */
  compact?: boolean;
}) {
  const [all, setAll] = useState(false);
  const covered = compact && !all ? organisation.covered.slice(0, 5) : organisation.covered;
  const gaps = compact && !all ? organisation.gaps.slice(0, 5) : organisation.gaps;
  const hidden = compact && !all && (organisation.covered.length > 5 || organisation.gaps.length > 5);
  return (
    <Block icon={<Network className="w-3.5 h-3.5" />} title="Organisation">
      <details open={compact}>
      <summary className="cursor-pointer text-sm text-apple-gray-600 hover:text-primary">
        You know {organisation.known} of {plural(organisation.people, 'person', 'people')} in the org chart ({plural(organisation.units, 'unit')}).
      </summary>
      <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <table className="w-full text-sm">
          <thead className="text-xs text-apple-gray-500">
            <tr>
              <th scope="col" className="text-left font-medium pb-1">Unit</th>
              <th scope="col" className="text-left font-medium pb-1">Head</th>
              <th scope="col" className="text-right font-medium pb-1">Known</th>
            </tr>
          </thead>
          <tbody>
            {covered.map((u) => (
              <tr key={u.unit} className="border-t border-apple-gray-100 align-top">
                <td className="py-1 pr-2 font-medium text-apple-gray-900 whitespace-nowrap">{u.unit}</td>
                <td className="py-1 pr-2 text-apple-gray-700"><span className="line-clamp-1" title={u.head ? `${u.head.name} · ${u.head.title}` : ''}>{u.head ? u.head.name : '—'}</span>
                  {u.known_names.length > 0 && <span className="block text-xs text-apple-gray-500 line-clamp-1">{u.known_names.join(', ')}</span>}</td>
                <td className="py-1 text-right tabular-nums text-apple-gray-600 whitespace-nowrap">{u.known} / {u.people}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div>
          <div className="text-xs text-apple-gray-500 mb-1">Biggest units where you know nobody yet</div>
          <div className="space-y-1.5">
            {gaps.map((u) => (
              <button key={u.unit} type="button" onClick={() => onAsk(`Who leads ${u.unit} and what do they work on?`)}
                className="w-full text-left px-3 py-2 rounded-lg border border-apple-gray-200 hover:border-primary text-sm disabled:opacity-50" title={`Ask: who leads ${u.unit}?`}>
                <span className="font-medium text-apple-gray-900">{u.unit}</span>
                <span className="text-apple-gray-500"> · {plural(u.people, 'person', 'people')}{u.head ? ` · ${u.head.name}` : ''}</span>
                {u.head?.title && <span className="block text-xs text-apple-gray-500 line-clamp-1">{u.head.title}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
      {hidden && <button type="button" onClick={() => setAll(true)} className="bx-showall-btn mt-2">Show all ({Math.max(organisation.covered.length, organisation.gaps.length)})</button>}
      </details>
    </Block>
  );
}
