/**
 * Product heatmap page (/products)
 * ================================
 *
 * Accounts (rows) x products (columns) from GET /api/statistics/products: who talks about what. Cell colour
 * (lilac to ink, 5 steps, with the number) shows how many notes name the product; a ring marks a mention in
 * the last 30 days. "White space" outlines products an account never mentioned while accounts of the same
 * cluster do. A click on a cell opens a side sheet with the notes (sensitive notes: title only). Account
 * names are masked like everywhere else. Matrix logic: utils/products/heatmap.ts. Styles: styles/bubble/products.css.
 */
import AiBubbles from '../common/AiBubbles';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Grid3x3, Lock, RefreshCw, Search, X } from 'lucide-react';
import IncludePrivateChip from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import TopNav from '../common/TopNav';
import {
  getProductHeatmap, getProductHeatmapNotes, type HeatmapAccount, type HeatmapNotes, type ProductHeatmap,
} from '../../services/api/product-heatmap.api';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import { buildMatrix, formatDateDe, isRecent, LEVELS, levelFor, levelStart, PERIODS, tooltipText } from '../../utils/products/heatmap';

interface Selected { account: HeatmapAccount; product: string }

/** `embedded`: a tab of Statistics, without its own navigation, page title, private switch and reload: the Statistics
 * header has those (pass its `includePrivate` and bump `reloadKey` on its Refresh). */
export default function ProductHeatmapPage({ embedded = false, includePrivate: outerPrivate, reloadKey = 0 }: {
  embedded?: boolean; includePrivate?: boolean; reloadKey?: number;
} = {}) {
  const navigate = useNavigate();
  const masked = useAccountMask();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]['id']>('all');
  const [search, setSearch] = useState('');
  const [whiteSpace, setWhiteSpace] = useState(false);
  const [data, setData] = useState<ProductHeatmap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [ownPrivate, setIncludePrivate] = useIncludePrivate('products');
  const includePrivate = embedded && outerPrivate !== undefined ? outerPrivate : ownPrivate;
  const [selected, setSelected] = useState<Selected | null>(null);
  const [notes, setNotes] = useState<HeatmapNotes | null>(null);
  const days = PERIODS.find((p) => p.id === period)?.days ?? null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getProductHeatmap(days, includePrivate));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the product heatmap');
    } finally {
      setLoading(false);
    }
  }, [days, includePrivate]);
  useEffect(() => { void load(); }, [load, reloadKey]);

  useEffect(() => {
    if (!selected) { setNotes(null); return; }
    let live = true;
    setNotes(null);
    getProductHeatmapNotes(selected.product, selected.account.id, days).then((r) => { if (live) setNotes(r); }).catch(() => { if (live) setNotes({ product: selected.product, total: 0, notes: [] }); });
    return () => { live = false; };
  }, [selected, days]);

  const matrix = useMemo(() => (data ? buildMatrix(data, search) : null), [data, search]);
  const today = useMemo(() => new Date(), []);
  const name = (n: string) => maskAccountText(n, masked);
  const isEmpty = !!data && data.cells.length === 0;

  return (
    <div className={embedded ? 'ph-page ph-embedded' : 'min-h-screen bg-apple-gray-50 ph-page'}>
      {!embedded && <TopNav />}
      <div className={embedded ? 'space-y-5 ph-wrap' : 'max-w-6xl mx-auto px-6 py-6 space-y-5 ph-wrap'}>
        <div className="ph-head">
          {!embedded && <span className="ph-head-ic"><Grid3x3 className="w-5 h-5" /></span>}
          <div className="ph-head-tx">
            {!embedded && <h1 className="text-2xl font-semibold text-apple-gray-900">Products</h1>}
            <p className="text-sm text-apple-gray-500">Who talks about what: notes per account and product from Settings, Product highlights.</p>
          </div>
          <div className="ph-head-act">
            <div className="ph-chips" role="group" aria-label="Period">
              {PERIODS.map((p) => (
                <button key={p.id} type="button" className={`ph-chip${period === p.id ? ' is-on' : ''}`} aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>{p.label}</button>
              ))}
            </div>
            <label className="ph-search">
              <Search className="w-4 h-4" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Account or product" aria-label="Search accounts or products" />
            </label>
            <button type="button" className={`ph-chip${whiteSpace ? ' is-on' : ''}`} aria-pressed={whiteSpace} onClick={() => setWhiteSpace((v) => !v)}
              title="Outline products an account never mentioned while accounts of the same cluster do">White space</button>
            {!embedded && <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />}
            {!embedded && <button type="button" className="ph-chip" onClick={() => void load()} title="Reload"><RefreshCw className={`w-3.5 h-3.5${loading ? ' animate-spin' : ''}`} /></button>}
          </div>
        </div>

        {error && <div className="ph-card ph-note" role="alert">{error}</div>}
        {!error && loading && !data && <div className="ph-card ph-note"><AiBubbles variant="field" label="Counting product mentions…" /></div>}
        {isEmpty && <div className="ph-card ph-note">No product is mentioned in the notes of this period. Products come from Settings, Product highlights.</div>}

        {matrix && !isEmpty && (
          <div className="ph-card">
            <div className="ph-legend" aria-label="Legend">
              <span>Fewer notes</span>
              {Array.from({ length: LEVELS }, (_, i) => (
                <span key={i} className={`ph-sw lv${i + 1}`} title={`from ${levelStart(i + 1, matrix.max)} ${levelStart(i + 1, matrix.max) === 1 ? 'note' : 'notes'}`} />
              ))}
              <span>more (up to {matrix.max})</span>
              <span className="ph-legend-sep"><span className="ph-ring-demo" /> mentioned in the last 30 days</span>
              {whiteSpace && <span className="ph-legend-sep"><span className="ph-ws-demo" /> white space</span>}
            </div>
            <div className="ph-scroll">
              <table className="ph-grid" data-testid="product-heatmap">
                <thead>
                  <tr>
                    <th className="ph-corner" scope="col">Account</th>
                    {matrix.columns.map((p) => <th key={p} scope="col" className="ph-col"><span title={p}>{p}</span></th>)}
                  </tr>
                </thead>
                <tbody>
                  {matrix.rows.map((acc) => (
                    <tr key={acc.id}>
                      <th scope="row" className="ph-row"><span className={ACCOUNT_NAME_CLASS}>{name(acc.name)}</span><small>{acc.total}</small></th>
                      {matrix.columns.map((p) => {
                        const cell = matrix.cell(acc.id, p);
                        const ws = whiteSpace && matrix.whiteSpace(acc.id, p);
                        const tip = tooltipText(name(acc.name), p, cell, ws);
                        return (
                          <td key={p}>
                            {cell ? (
                              <button type="button" className={`ph-cell lv${levelFor(cell.notes, matrix.max)}${isRecent(cell.last_mention, today) ? ' is-recent' : ''}${selected?.account.id === acc.id && selected.product === p ? ' is-sel' : ''}`}
                                title={tip} aria-label={tip} onClick={() => setSelected({ account: acc, product: p })}>{cell.notes}</button>
                            ) : (
                              <span className={`ph-cell lv0${ws ? ' is-gap' : ''}`} title={tip} aria-label={tip} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" className="ph-row">Total</th>
                    {matrix.columns.map((p) => <td key={p} className="ph-total">{matrix.columnTotals[p] ?? 0}</td>)}
                  </tr>
                </tfoot>
              </table>
              {matrix.rows.length === 0 && <p className="ph-note">Nothing matches "{search}".</p>}
            </div>
          </div>
        )}
      </div>

      {selected && (
        <aside className="ph-sheet" aria-label="Notes of the selected cell" data-testid="product-sheet">
          <div className="ph-sheet-head">
            <div>
              <h2>{selected.product}</h2>
              <p><span className={ACCOUNT_NAME_CLASS}>{name(selected.account.name)}</span>{notes ? `, ${notes.total} ${notes.total === 1 ? 'note' : 'notes'}` : ''}</p>
            </div>
            <button type="button" className="ph-x" onClick={() => setSelected(null)} aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
          {!notes && <div className="ph-note"><AiBubbles variant="field" label="Loading the notes…" /></div>}
          <ul className="ph-notes">
            {notes?.notes.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => navigate(`/?account=${n.account_id}&note=${n.id}`)}>
                  <span className="ph-nt">{n.is_sensitive && <><Lock className="w-3 h-3" aria-hidden="true" /><span className="sr-only">Sensitive</span></>} {n.title || 'Untitled'}</span>
                  <span className="ph-ns">{formatDateDe(n.date)} · <span className={ACCOUNT_NAME_CLASS}>{name(n.account_name)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}
