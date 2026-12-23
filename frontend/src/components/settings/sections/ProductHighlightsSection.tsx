import { useMemo, useState } from 'react';
import { Plus, Search, Edit2, Trash2, ArrowLeftRight, X } from 'lucide-react';
import type { ProductHighlight } from '../../../services/api';
import { SectionHeader, primaryActionClass } from './SectionHeader';
import { SettingsTabs, SettingsTabPanel, useSettingsTab } from '../SettingsTabs';
import { AlphaJump } from './LongList';
import { groupByLetter, matchesQuery } from '../../../utils/settings/longLists';
import { showUndoToast } from '../../common/UndoToast';
import { useUnsavedForm } from '../../../hooks/useUnsavedInput';

interface ProductHighlightsSectionProps {
  productHighlights: ProductHighlight[];
  onCreateHighlight: (name: string, isCompetitor: boolean) => Promise<boolean>;
  onUpdateHighlight: (highlight: ProductHighlight) => Promise<boolean>;
  onDeleteHighlight: (highlight: ProductHighlight) => Promise<void>;
}

const KIND_TABS = ['own', 'competitor'] as const;
type Kind = (typeof KIND_TABS)[number];

/**
 * Product highlights: a dense grid of the names as they appear in notes, one tab for own products and
 * one for competitors (kept in `?ptab=`), grouped by letter with an A–Z jump. Edit, move to the other
 * tab and delete appear on hover and on keyboard focus.
 */
export function ProductHighlightsSection({
  productHighlights,
  onCreateHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
}: ProductHighlightsSectionProps) {
  const [productSearchQuery, setProductSearchQuery] = useState('');
  const [showNewHighlightForm, setShowNewHighlightForm] = useState(false);
  const [editingHighlight, setEditingHighlight] = useState<ProductHighlight | null>(null);

  // New highlight state
  const [newProductName, setNewProductName] = useState('');
  const [newProductIsCompetitor, setNewProductIsCompetitor] = useState(false);
  useUnsavedForm(showNewHighlightForm ? 'new' : null, [newProductName, newProductIsCompetitor]);
  useUnsavedForm(editingHighlight?.id ?? null, editingHighlight);

  const [tab, setTab] = useSettingsTab({ scope: 'product-highlights', tabs: KIND_TABS, defaultTab: 'own', param: 'ptab' });
  const kind = tab as Kind;

  const matches = useMemo(
    () => productHighlights.filter((h) => matchesQuery(productSearchQuery, [h.product_name])),
    [productHighlights, productSearchQuery],
  );
  const ownCount = productHighlights.filter((h) => !h.is_competitor).length;
  const competitorCount = productHighlights.length - ownCount;
  const ownMatches = matches.filter((h) => !h.is_competitor).length;
  const competitorMatches = matches.length - ownMatches;
  const searching = productSearchQuery.trim() !== '';

  const inTab = useMemo(() => matches.filter((h) => (kind === 'competitor') === h.is_competitor), [matches, kind]);
  const letters = useMemo(() => groupByLetter(inTab, (h) => h.product_name), [inTab]);
  const available = useMemo(() => new Set(letters.map(([l]) => l)), [letters]);
  const otherKind: Kind = kind === 'own' ? 'competitor' : 'own';
  const otherMatches = kind === 'own' ? competitorMatches : ownMatches;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProductName.trim()) return;

    if (!(await onCreateHighlight(newProductName.trim(), newProductIsCompetitor))) return;
    setTab(newProductIsCompetitor ? 'competitor' : 'own'); // show the tab the new name went to
    setShowNewHighlightForm(false);
    setNewProductName('');
    setNewProductIsCompetitor(false);
  };

  const handleUpdate = async () => {
    if (!editingHighlight) return;
    if (!(await onUpdateHighlight(editingHighlight))) return;
    setEditingHighlight(null);
  };

  const handleCancelEdit = () => {
    setEditingHighlight(null);
  };

  const handleCancelNew = () => {
    setShowNewHighlightForm(false);
    setNewProductName('');
    setNewProductIsCompetitor(false);
  };

  // Move a name to the other tab in one click; Undo moves it back.
  const handleToggleKind = async (highlight: ProductHighlight) => {
    if (!(await onUpdateHighlight({ ...highlight, is_competitor: !highlight.is_competitor }))) return;
    showUndoToast({
      message: `${highlight.product_name} is now ${highlight.is_competitor ? 'an own product' : 'a competitor'}`,
      onUndo: async () => { await onUpdateHighlight(highlight); },
    });
  };

  const jumpTo = (letter: string) => {
    const el = document.getElementById(`ph-letter-${letter === '#' ? 'num' : letter}`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    el?.querySelector<HTMLElement>('.bx-ll-acts button')?.focus({ preventScroll: true });
  };

  const renderEdit = (highlight: ProductHighlight, editing: ProductHighlight) => (
    <div key={highlight.id} className="bx-prod-edit bx-srow">
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-apple-gray-700 mb-2" htmlFor="editProductName">
            Product Name <span className="text-error">*</span>
          </label>
          <input
            id="editProductName"
            type="text"
            value={editing.product_name}
            onChange={(e) => setEditingHighlight({ ...editing, product_name: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
            autoFocus
          />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            id="editIsCompetitor"
            checked={editing.is_competitor}
            onChange={(e) => setEditingHighlight({ ...editing, is_competitor: e.target.checked })}
            className="w-4 h-4 text-error border-apple-gray-300 rounded focus:ring-red-500"
          />
          <label htmlFor="editIsCompetitor" className="text-sm text-apple-gray-700">
            Mark as competitor product (highlighted in <span className="font-bold text-error">red</span>)
          </label>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleUpdate}
            disabled={!editing.product_name.trim()}
            className="px-3 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50"
          >
            Save
          </button>
          <button
            onClick={handleCancelEdit}
            className="px-3 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );

  const renderCell = (highlight: ProductHighlight) => {
    if (editingHighlight?.id === highlight.id) return renderEdit(highlight, editingHighlight);
    const name = highlight.product_name;
    return (
      <div key={highlight.id} className="bx-prod-cell bx-ll-hoverrow">
        <span
          title={name}
          className={`bx-cs-prod bx-prod-name font-bold px-2 py-1 rounded ${highlight.is_competitor ? 'is-comp text-error bg-error-light' : 'is-own text-info bg-info-light'}`}
        >
          <span className="bx-prod-tx">{name}</span>
        </span>
        <span className="bx-ll-acts">
          <button type="button" className="bx-ll-ib" onClick={() => setEditingHighlight(highlight)} aria-label={`Edit ${name}`} title="Edit">
            <Edit2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="bx-ll-ib"
            onClick={() => void handleToggleKind(highlight)}
            aria-label={highlight.is_competitor ? `Mark ${name} as an own product` : `Mark ${name} as a competitor`}
            title={highlight.is_competitor ? 'Mark as own product (blue)' : 'Mark as competitor (red)'}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
          <button type="button" className="bx-ll-ib is-del" onClick={() => onDeleteHighlight(highlight)} aria-label={`Delete ${name}`} title="Delete">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-6 bx-prod">
      <SectionHeader
        title={`Product Highlights (${searching ? `${matches.length} / ${productHighlights.length}` : productHighlights.length})`}
        description={
          <>
            Product names highlighted in notes:
            <span className="font-semibold text-info ml-1">Own products (blue)</span> or
            <span className="font-semibold text-error ml-1">Competitors (red)</span>. Point at a name to edit, move or delete it.
          </>
        }
        actions={
          !showNewHighlightForm && (
            <button data-opens="sc-new-product-name" onClick={() => setShowNewHighlightForm(true)} className={primaryActionClass}>
              <Plus className="w-4 h-4" />
              Add Product
            </button>
          )
        }
      />

      {/* New Highlight Form */}
      {showNewHighlightForm && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 id="sc-new-product-name" className="text-base font-semibold text-apple-gray-900 mb-4">Add New Product Name</h3>
          <form onSubmit={handleCreate} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Product Name <span className="text-error">*</span>
              </label>
              <input
                type="text"
                value={newProductName}
                onChange={(e) => setNewProductName(e.target.value)}
                placeholder="e.g., nimbus, Oracle, Databricks, SAP"
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                autoFocus
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="isCompetitor"
                checked={newProductIsCompetitor}
                onChange={(e) => setNewProductIsCompetitor(e.target.checked)}
                className="w-4 h-4 text-error border-apple-gray-300 rounded focus:ring-red-500"
              />
              <label htmlFor="isCompetitor" className="text-sm text-apple-gray-700">
                Mark as competitor product (will be highlighted in <span className="font-bold text-error">red</span> instead of <span className="font-bold text-info">blue</span>)
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={!newProductName.trim()}
                className="px-4 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Add
              </button>
              <button
                type="button"
                onClick={handleCancelNew}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {productHighlights.length === 0 ? (
        <div className="bx-cs-empty bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-8 text-center text-apple-gray-500">
          No product highlights yet. Add product names to highlight them in notes.
        </div>
      ) : (
        <>
          <div className="bx-ll-toolbar">
            <SettingsTabs
              label="Product highlights"
              idPrefix="products"
              active={kind}
              onChange={setTab}
              tabs={[
                { id: 'own', label: 'Own products', count: searching ? `${ownMatches} / ${ownCount}` : ownCount, title: 'Highlighted in blue' },
                { id: 'competitor', label: 'Competitors', count: searching ? `${competitorMatches} / ${competitorCount}` : competitorCount, title: 'Highlighted in red' },
              ]}
            />
            <div className="relative bx-cs-search bx-ll-search">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
              <input
                type="text"
                placeholder="Search product names..."
                aria-label="Search product names"
                value={productSearchQuery}
                onChange={(e) => setProductSearchQuery(e.target.value)}
                className="w-full pl-10 pr-9 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
              {productSearchQuery && (
                <button type="button" aria-label="Clear the search" onClick={() => setProductSearchQuery('')} className="bx-ll-clear">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <SettingsTabPanel idPrefix="products" active={kind} className="bx-prod-panel">
            {inTab.length > 0 && letters.length > 1 && (
              <AlphaJump available={available} onJump={jumpTo} label={`Jump to a letter in ${kind === 'own' ? 'own products' : 'competitors'}`} />
            )}
            {inTab.length === 0 ? (
              <div className="bx-cs-empty bx-prod-empty p-8 text-center text-apple-gray-500">
                {searching ? <>No {kind === 'own' ? 'own products' : 'competitors'} match "{productSearchQuery}".</> : <>No {kind === 'own' ? 'own products' : 'competitors'} yet.</>}
                {otherMatches > 0 && (
                  <button type="button" className="bx-ll-link" onClick={() => setTab(otherKind)}>
                    Show {otherMatches} in {otherKind === 'own' ? 'Own products' : 'Competitors'}
                  </button>
                )}
              </div>
            ) : (
              <div className="bx-prod-board" data-testid="product-grid">
                {letters.map(([letter, items]) => (
                  <section key={letter} className="bx-prod-sec" id={`ph-letter-${letter === '#' ? 'num' : letter}`} aria-label={`${letter}: ${items.length}`}>
                    <div className="bx-prod-letter" aria-hidden="true">
                      <b>{letter}</b>
                      <span>{items.length}</span>
                    </div>
                    <div className="bx-prod-grid">{items.map(renderCell)}</div>
                  </section>
                ))}
              </div>
            )}
          </SettingsTabPanel>
        </>
      )}
    </div>
  );
}
