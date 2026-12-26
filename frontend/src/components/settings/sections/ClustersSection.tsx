import { useState } from 'react';
import { Plus, Search, Edit2, Trash2, Check, Archive } from 'lucide-react';
import type { Cluster, Account } from '../../../types';
import { getAccountBrand } from '../../../utils/account';
import { SectionHeader, primaryActionClass, InitialsAvatar, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';
import { useUnsavedForm } from '../../../hooks/useUnsavedInput';

interface ClustersSectionProps {
  clusters: Cluster[];
  clusterAccounts: Record<number, Account[]>;
  accounts: Account[];
  onCreateCluster: (data: { name: string; description?: string }, accountIds?: number[]) => Promise<boolean>;
  onUpdateCluster: (cluster: Cluster, accountIds?: number[]) => Promise<boolean>;
  onArchiveCluster: (cluster: Cluster) => Promise<void>;
  onDeleteCluster: (cluster: Cluster) => Promise<void>;
}

export function ClustersSection({
  clusters,
  clusterAccounts,
  accounts,
  onCreateCluster,
  onUpdateCluster,
  onArchiveCluster,
  onDeleteCluster,
}: ClustersSectionProps) {
  const [clusterSearchQuery, setClusterSearchQuery] = useState('');
  const [showNewClusterForm, setShowNewClusterForm] = useState(false);
  const [editingCluster, setEditingCluster] = useState<Cluster | null>(null);

  // New cluster state
  const [newClusterName, setNewClusterName] = useState('');
  const [newClusterDescription, setNewClusterDescription] = useState('');
  const [newClusterAccountIds, setNewClusterAccountIds] = useState<number[]>([]);

  // Edit cluster account selection
  const [editingAccountIds, setEditingAccountIds] = useState<number[]>([]);
  useUnsavedForm(showNewClusterForm ? 'new' : null, [newClusterName, newClusterDescription, newClusterAccountIds]);
  useUnsavedForm(editingCluster?.id ?? null, [editingCluster, editingAccountIds]);

  const toggleNewAccount = (accountId: number) => {
    setNewClusterAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  };

  const toggleEditAccount = (accountId: number) => {
    setEditingAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  };

  const startEditing = (cluster: Cluster) => {
    const memberIds =
      clusterAccounts[cluster.id]?.map((acc) => acc.id) ??
      accounts.filter((acc) => acc.clusters?.some((c) => c.id === cluster.id)).map((acc) => acc.id);
    setEditingAccountIds(memberIds);
    setEditingCluster(cluster);
  };

  const filteredClusters = clusters.filter(cluster =>
    cluster.name.toLowerCase().includes(clusterSearchQuery.toLowerCase()) ||
    (cluster.description && cluster.description.toLowerCase().includes(clusterSearchQuery.toLowerCase()))
  );

  const handleCreate = async () => {
    if (!(await onCreateCluster(
      {
        name: newClusterName.trim(),
        description: newClusterDescription.trim() || undefined,
      },
      newClusterAccountIds
    ))) return;
    setShowNewClusterForm(false);
    setNewClusterName('');
    setNewClusterDescription('');
    setNewClusterAccountIds([]);
  };

  const handleUpdate = async () => {
    if (!editingCluster) return;
    if (!(await onUpdateCluster(editingCluster, editingAccountIds))) return;
    setEditingCluster(null);
    setEditingAccountIds([]);
  };

  const handleCancelEdit = () => {
    setEditingCluster(null);
    setEditingAccountIds([]);
  };

  const handleCancelNew = () => {
    setShowNewClusterForm(false);
    setNewClusterName('');
    setNewClusterDescription('');
    setNewClusterAccountIds([]);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Clusters / Groups (${filteredClusters.length}${clusterSearchQuery ? ` / ${clusters.length}` : ''})`}
        description="Group accounts into clusters. Assign accounts to a cluster here, or pick clusters from the Accounts section — both stay in sync."
        actions={
          !showNewClusterForm && (
            <button data-opens="sc-new-cluster" onClick={() => setShowNewClusterForm(true)} className={primaryActionClass}>
              <Plus className="w-4 h-4" />
              New Cluster
            </button>
          )
        }
      />

      {/* New Cluster Form */}
      {showNewClusterForm && (
        <div className="bx-sheet bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 id="sc-new-cluster" className="text-base font-semibold text-apple-gray-900 mb-4">Create New Cluster</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Name <span className="text-error">*</span>
              </label>
              <input
                type="text"
                value={newClusterName}
                onChange={(e) => setNewClusterName(e.target.value)}
                placeholder="e.g. Mid Market" data-suggest
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Description
              </label>
              <textarea
                value={newClusterDescription}
                onChange={(e) => setNewClusterDescription(e.target.value)}
                placeholder="Optional description"
                rows={3}
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Accounts (optional)
              </label>
              <div className="max-h-48 overflow-y-auto bg-apple-gray-50 rounded-lg p-2 space-y-1">
                {accounts.length === 0 && (
                  <div className="text-xs text-apple-gray-400 italic px-2 py-1">No accounts available yet</div>
                )}
                {accounts.map((account) => {
                  const brand = getAccountBrand(account);
                  const IconComponent = brand.Icon;
                  const selected = newClusterAccountIds.includes(account.id);
                  return (
                    <button
                      key={account.id}
                      type="button"
                      onClick={() => toggleNewAccount(account.id)}
                      className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition-colors ${
                        selected ? 'bg-apple-blue-50 text-apple-blue-700' : 'hover:bg-apple-gray-100 text-apple-gray-700'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <IconComponent className="w-4 h-4" />
                        {account.name}
                      </span>
                      {selected && <Check className="w-4 h-4 text-apple-blue-600" />}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCreate}
                disabled={!newClusterName.trim()}
                className="px-4 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create
              </button>
              <button
                onClick={handleCancelNew}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <StatTiles
        items={[
          { label: 'Clusters', value: clusters.length, tone: 'acc' },
          { label: 'Accounts in a cluster', value: new Set(Object.values(clusterAccounts).flat().map((a) => a.id)).size, tone: 'mint' },
          { label: 'Accounts without a cluster', value: accounts.filter((a) => !a.clusters || a.clusters.length === 0).length, tone: 'sun' },
        ]}
      />

      {/* Search */}
      <div className="bx-ssearch bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
        <div className="relative">
          <input
            type="text"
            placeholder="Search clusters..."
            value={clusterSearchQuery}
            onChange={(e) => setClusterSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
          />
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
        </div>
      </div>

      {/* Clusters List */}
      <div className="bx-slist bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {filteredClusters.map((cluster) => (
          <div key={cluster.id} className="p-4 bx-srow">
            {editingCluster?.id === cluster.id ? (
              <div className="space-y-4">
                <SheetTitle>Edit {cluster.name}</SheetTitle>
                <div>
                  <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                    Name <span className="text-error">*</span>
                  </label>
                  <input
                    type="text"
                    value={editingCluster.name}
                    onChange={(e) => setEditingCluster({ ...editingCluster, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                    Description
                  </label>
                  <textarea
                    value={editingCluster.description || ''}
                    onChange={(e) => setEditingCluster({ ...editingCluster, description: e.target.value })}
                    rows={3}
                    className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                    Accounts (optional)
                  </label>
                  <div className="max-h-48 overflow-y-auto bg-apple-gray-50 rounded-lg p-2 space-y-1">
                    {accounts.length === 0 && (
                      <div className="text-xs text-apple-gray-400 italic px-2 py-1">No accounts available yet</div>
                    )}
                    {accounts.map((account) => {
                      const brand = getAccountBrand(account);
                      const IconComponent = brand.Icon;
                      const selected = editingAccountIds.includes(account.id);
                      return (
                        <button
                          key={account.id}
                          type="button"
                          onClick={() => toggleEditAccount(account.id)}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition-colors ${
                            selected ? 'bg-apple-blue-50 text-apple-blue-700' : 'hover:bg-apple-gray-100 text-apple-gray-700'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <IconComponent className="w-4 h-4" />
                            {account.name}
                          </span>
                          {selected && <Check className="w-4 h-4 text-apple-blue-600" />}
                        </button>
                      );
                    })}
                  </div>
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
                  <DangerZone what="cluster" onArchive={() => onArchiveCluster(cluster)} onDelete={() => onDeleteCluster(cluster)} />
              </div>
            ) : (
              <div className="flex items-start justify-between">
                <InitialsAvatar name={cluster.name} />
                <div className="flex-1">
                  <div className="font-medium text-apple-gray-900">{cluster.name}</div>
                  {cluster.description && (
                    <div className="text-sm text-apple-gray-500 mt-1">{cluster.description}</div>
                  )}
                  {clusterAccounts[cluster.id] && clusterAccounts[cluster.id].length > 0 && (
                    <div className="mt-3">
                      <div className="text-xs font-medium text-apple-gray-600 mb-2">
                        Accounts ({clusterAccounts[cluster.id].length})
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <ExpandableChips limit={8} items={clusterAccounts[cluster.id].map((acc) => {
                          const brand = getAccountBrand(acc);
                          const IconComponent = brand.Icon;
                          return (
                            <span
                              key={acc.id}
                              className={`inline-flex items-center px-2 py-0.5 ${brand.bg} ${brand.text} text-xs rounded`}
                            >
                              <IconComponent className="w-3 h-3 mr-1" />
                              {acc.name}
                            </span>
                          );
                        })} />
                      </div>
                    </div>
                  )}
                  {(!clusterAccounts[cluster.id] || clusterAccounts[cluster.id].length === 0) && (
                    <div className="text-xs text-apple-gray-400 italic mt-2">No accounts assigned</div>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-4">
                  <button
                    onClick={() => startEditing(cluster)}
                    aria-label={`Edit cluster ${cluster.name}`}
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onArchiveCluster(cluster)}
                    aria-label={`Archive cluster ${cluster.name}`}
                    title="Archive (restorable)"
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDeleteCluster(cluster)}
                    aria-label={`Delete cluster ${cluster.name} permanently`}
                    title="Delete permanently"
                    className="bx-ib bx-ib--del p-2 text-error hover:bg-error-light rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {filteredClusters.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {clusterSearchQuery ? `No clusters found matching "${clusterSearchQuery}"` : 'No clusters found'}
          </div>
        )}
      </div>
    </div>
  );
}