import { useState } from 'react';
import { Plus, Search, Edit2, Trash2 } from 'lucide-react';
import type { ProductHighlight } from '../../../services/api';
import { SectionHeader, primaryActionClass } from './SectionHeader';

interface ProductHighlightsSectionProps {
  productHighlights: ProductHighlight[];
  onCreateHighlight: (name: string, isCompetitor: boolean) => Promise<void>;
  onUpdateHighlight: (highlight: ProductHighlight) => Promise<void>;
  onDeleteHighlight: (highlight: ProductHighlight) => Promise<void>;
}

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

  const [kindFilter, setKindFilter] = useState<'all' | 'internal' | 'competitor'>('all');
  const ownCount = productHighlights.filter(h => !h.is_competitor).length;
  const competitorCount = productHighlights.length - ownCount;

  const filteredHighlights = productHighlights.filter(highlight =>
    highlight.product_name.toLowerCase().includes(productSearchQuery.toLowerCase()) &&
    (kindFilter === 'all' || (kindFilter === 'competitor') === highlight.is_competitor)
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProductName.trim()) return;
    
    await onCreateHighlight(newProductName.trim(), newProductIsCompetitor);
    setShowNewHighlightForm(false);
    setNewProductName('');
    setNewProductIsCompetitor(false);
  };

  const handleUpdate = async () => {
    if (!editingHighlight) return;
    await onUpdateHighlight(editingHighlight);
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

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Product Highlights (${filteredHighlights.length}${productSearchQuery ? ` / ${productHighlights.length}` : ''})`}
        description={
          <>
            Product names highlighted in notes:
            <span className="font-semibold text-info ml-1">Own products (blue)</span> or
            <span className="font-semibold text-error ml-1">Competitors (red)</span>
          </>
        }
        actions={
          !showNewHighlightForm && (
            <button onClick={() => setShowNewHighlightForm(true)} className={primaryActionClass}>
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

      {productHighlights.length > 0 && (
        <div className="bx-cs-tiles bx-cs-tiles3">
          <div className="bx-cs-tile is-sky"><b>{ownCount}</b><span>own products</span></div>
          <div className="bx-cs-tile is-peach"><b>{competitorCount}</b><span>Competitors</span></div>
          <div className="bx-cs-tile is-lilac"><b>{productHighlights.length}</b><span>Highlighted names</span></div>
        </div>
      )}

      {/* Search Bar */}
      {productHighlights.length > 0 && (
        <div className="bx-cs-toolbar">
          <div className="relative bx-cs-search">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
            <input
              type="text"
              placeholder="Search product names..."
              value={productSearchQuery}
              onChange={(e) => setProductSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
          </div>
          <div className="bx-cs-seg" role="group" aria-label="Filter products">
            {([['all', 'All'], ['internal', 'Own'], ['competitor', 'Competitors']] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={kindFilter === key} className={kindFilter === key ? 'is-active' : ''} onClick={() => setKindFilter(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Highlights List */}
      <div className="bx-cs-list bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {productHighlights.length === 0 ? (
          <div className="bx-cs-empty p-8 text-center text-apple-gray-500">
            No product highlights yet. Add product names to highlight them in notes.
          </div>
        ) : (
          filteredHighlights.map((highlight) => (
            <div key={highlight.id} className="bx-cs-li p-4">
              {editingHighlight?.id === highlight.id ? (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Product Name <span className="text-error">*</span>
                    </label>
                    <input
                      type="text"
                      value={editingHighlight.product_name}
                      onChange={(e) => setEditingHighlight({ ...editingHighlight, product_name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="editIsCompetitor"
                      checked={editingHighlight.is_competitor}
                      onChange={(e) => setEditingHighlight({ ...editingHighlight, is_competitor: e.target.checked })}
                      className="w-4 h-4 text-error border-apple-gray-300 rounded focus:ring-red-500"
                    />
                    <label htmlFor="editIsCompetitor" className="text-sm text-apple-gray-700">
                      Mark as competitor product (highlighted in <span className="font-bold text-error">red</span>)
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleUpdate}
                      className="px-3 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover"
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
              ) : (
                <div className="flex items-center justify-between">
                  <div className="flex-1">
                    <div className="font-medium text-apple-gray-900">
                      <span className={`bx-cs-prod font-bold px-2 py-1 rounded ${highlight.is_competitor ? 'is-comp' : 'is-own'} ${
                        highlight.is_competitor
                          ? 'text-error bg-error-light'
                          : 'text-info bg-info-light'
                      }`}>
                        {highlight.product_name}
                      </span>
                      {highlight.is_competitor && (
                        <span className="bx-cs-badge ml-2 text-xs text-error font-medium">(Competitor)</span>
                      )}
                    </div>
                    <p className="text-xs text-apple-gray-500 mt-1">
                      This is how it will appear in notes
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setEditingHighlight(highlight)}
                      className="p-2 text-apple-gray-600 hover:bg-apple-gray-100 rounded-lg"
                      title="Edit"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => onDeleteHighlight(highlight)}
                      className="p-2 text-error hover:bg-error-light rounded-lg"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
        {filteredHighlights.length === 0 && productHighlights.length > 0 && (
          <div className="bx-cs-empty p-8 text-center text-apple-gray-500">
            No products found matching "{productSearchQuery}"
          </div>
        )}
      </div>
    </div>
  );
}