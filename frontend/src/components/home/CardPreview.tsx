/**
 * Small pictures of each card type for the "Add card" gallery: what the card looks like, drawn with a few shapes
 * (no data), so the gallery shows the idea at a glance instead of empty boxes.
 */
import type { CardType } from '../../utils/home/dashboard';

const C = { a: '#6D5DF6', b: '#F59E0B', c: '#22A06B', d: '#E5536B', e: '#2B9BD8', soft: 'var(--bx-soft, #F2F1F7)', ink: 'var(--bx-faint, #BAB9CC)' };

function Lines({ n = 3, tile = C.a }: { n?: number; tile?: string }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <g key={i} transform={`translate(8 ${10 + i * 16})`}>
          <rect width="10" height="10" rx="3" fill={tile} opacity=".25" />
          <rect x="15" y="1" width={56 - i * 8} height="4" rx="2" fill={C.ink} />
          <rect x="15" y="7" width={34 - i * 4} height="3" rx="1.5" fill={C.soft} />
          <rect x="78" y="2" width="14" height="6" rx="3" fill={C.soft} />
        </g>
      ))}
    </>
  );
}

export default function CardPreview({ type }: { type: CardType }) {
  let body: JSX.Element;
  switch (type) {
    case 'today':
      body = <><rect width="100" height="60" rx="8" fill="#1F1B3A" /><text x="12" y="40" fontSize="20" fontWeight="800" fill="#F87171">15</text><text x="42" y="40" fontSize="20" fontWeight="800" fill="#fff">23</text><text x="74" y="40" fontSize="20" fontWeight="800" fill="#A5B4FC">5</text></>;
      break;
    case 'capture':
      body = <>{[C.e, C.d, C.b, C.c, C.a].map((c, i) => <rect key={c} x={6 + i * 18.5} y="14" width="15" height="24" rx="5" fill={c} opacity=".3" />)}<rect x="6" y="44" width="88" height="8" rx="4" fill="none" stroke={C.ink} strokeDasharray="2 2" /></>;
      break;
    case 'ask':
      body = <><rect x="6" y="10" width="88" height="14" rx="7" fill={C.soft} /><circle cx="86" cy="17" r="5" fill={C.a} /><rect x="6" y="32" width="60" height="6" rx="3" fill={C.ink} /><rect x="6" y="44" width="48" height="6" rx="3" fill={C.ink} /></>;
      break;
    case 'accounts':
      body = <>{[[22, 30, 16, C.c], [50, 26, 12, C.b], [72, 34, 14, C.c], [40, 46, 8, C.d], [86, 14, 7, C.ink]].map(([x, y, r, c], i) => <circle key={i} cx={x as number} cy={y as number} r={r as number} fill={c as string} opacity=".35" />)}</>;
      break;
    case 'activities':
      body = <>{[0, 1, 2].map((i) => <g key={i}><rect x={6 + i * 31} y="8" width="27" height="46" rx="5" fill={[C.e, C.b, C.c][i]} opacity=".18" />{[0, 1].map((j) => <rect key={j} x={9 + i * 31} y={14 + j * 14} width="21" height="10" rx="3" fill="#fff" />)}</g>)}</>;
      break;
    case 'pipeline':
      body = <><text x="6" y="22" fontSize="14" fontWeight="800" fill={C.a}>€10M</text><rect x="6" y="30" width="88" height="6" rx="3" fill={C.soft} /><rect x="6" y="30" width="30" height="6" rx="3" fill={C.c} /><rect x="36" y="30" width="22" height="6" fill={C.b} /><rect x="58" y="30" width="18" height="6" fill={C.d} /><rect x="6" y="44" width="70" height="5" rx="2.5" fill={C.ink} /></>;
      break;
    case 'products':
    case 'opportunities':
      body = <>{[70, 54, 40, 26].map((w, i) => <g key={i}><rect x="6" y={8 + i * 12} width="88" height="6" rx="3" fill={C.soft} /><rect x="6" y={8 + i * 12} width={w} height="6" rx="3" fill={[C.a, C.b, C.c, C.e][i]} /></g>)}</>;
      break;
    case 'notesChart':
      body = <><path d="M6 48 C 20 40, 26 22, 40 28 S 62 44, 74 20 S 90 14, 94 12" stroke={C.a} strokeWidth="2.5" fill="none" /><path d="M6 48 C 20 40, 26 22, 40 28 S 62 44, 74 20 S 90 14, 94 12 L94 56 L6 56 Z" fill={C.a} opacity=".12" /><path d="M6 52 C 24 48, 40 40, 58 44 S 82 34, 94 36" stroke={C.b} strokeWidth="2" fill="none" /></>;
      break;
    case 'trending':
      body = <>{[0, 1, 2].map((i) => <g key={i} transform={`translate(6 ${8 + i * 16})`}><rect width="38" height="5" rx="2.5" fill={C.ink} /><path d={`M48 ${8 - i} l6 -3 l6 2 l6 -5 l6 ${i}`} stroke={i === 2 ? C.d : C.c} strokeWidth="2" fill="none" /><rect x="76" width="12" height="8" rx="4" fill={i === 2 ? C.d : C.c} opacity=".3" /></g>)}</>;
      break;
    case 'kpis':
      body = <>{[['2', C.a], ['50', C.ink], ['15', C.d]].map(([n, c], i) => <text key={i} x={8 + i * 32} y="38" fontSize="18" fontWeight="800" fill={c}>{n}</text>)}<rect x="8" y="44" width="20" height="4" rx="2" fill={C.soft} /><rect x="40" y="44" width="20" height="4" rx="2" fill={C.soft} /><rect x="72" y="44" width="20" height="4" rx="2" fill={C.soft} /></>;
      break;
    case 'goals':
      body = <><text x="6" y="24" fontSize="16" fontWeight="800" fill={C.b}>4</text>{[0, 1, 2].map((i) => <g key={i}><circle cx="10" cy={34 + i * 9} r="2.5" fill={C.b} /><rect x="16" y={32 + i * 9} width={60 - i * 10} height="4" rx="2" fill={C.ink} /></g>)}</>;
      break;
    case 'overdue':
      body = <Lines tile={C.d} />;
      break;
    case 'upcoming':
      body = <Lines tile={C.b} />;
      break;
    case 'recentNotes':
      body = <Lines tile={C.e} />;
      break;
    default:
      body = <Lines />;
  }
  return <svg viewBox="0 0 100 60" className="dash-prev" aria-hidden="true">{body}</svg>;
}
