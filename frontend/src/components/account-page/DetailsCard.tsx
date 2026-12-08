import { useEffect, useState } from 'react';
import { Archive, Check, Palette, Plus, Settings2, Target } from 'lucide-react';
import AccountLifecycleDialog, { type AccountLifecycleEvent } from './AccountLifecycleDialog';
import { createCluster, updateAccount } from '../../services/api';
import type { Account, Cluster } from '../../types';
import { getAccountBrand } from '../../utils/account';
import PersonalAccountSwitch from '../common/PersonalAccountSwitch';
import IconColorSelector from '../accounts/IconColorSelectorLazy';
import { Card, SearchField, buttonGhost, buttonPrimary, inputClass } from './ui';

interface DetailsCardProps {
  account: Account;
  clusters: Cluster[];
  onAccountChange: (account: Account) => void;
  /** Reload the group list (and the account) after a group was created. */
  onClustersChanged: () => Promise<void>;
  onError: (message: string) => void;
  /** The archive / delete dialog changed the account (archived, restored, content removed, deleted). */
  onLifecycleChanged?: (event: AccountLifecycleEvent) => void | Promise<void>;
}

const formatDate = (value?: string) =>
  value ? new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export default function DetailsCard({ account, clusters, onAccountChange, onClustersChanged, onError, onLifecycleChanged }: DetailsCardProps) {
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const memberIds = (account.clusters ?? []).map((c) => c.id);
  const [editingLook, setEditingLook] = useState(false);
  const [look, setLook] = useState({ iconName: account.icon_name, color: account.color, iconColor: account.icon_color });
  const [saving, setSaving] = useState(false);
  const [clusterQuery, setClusterQuery] = useState('');
  const [newGroup, setNewGroup] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);

  useEffect(() => {
    if (!editingLook) setLook({ iconName: account.icon_name, color: account.color, iconColor: account.icon_color });
  }, [account.icon_name, account.color, account.icon_color, editingLook]);

  const brand = getAccountBrand(account);
  const BrandIcon = brand.Icon;

  const toggleCluster = async (clusterId: number) => {
    const next = memberIds.includes(clusterId) ? memberIds.filter((id) => id !== clusterId) : [...memberIds, clusterId];
    try {
      onAccountChange(await updateAccount(account.id, { cluster_ids: next }));
    } catch (error) {
      console.error('Failed to update clusters', error);
      onError('Could not update the clusters');
    }
  };

  const addGroup = async () => {
    const name = (newGroup ?? '').trim();
    if (!name) return;
    setCreatingGroup(true);
    try {
      await createCluster({ name, account_ids: [account.id] });
      await onClustersChanged();
      setNewGroup(null);
    } catch (error) {
      console.error('Failed to create group', error);
      onError('Could not create the group (does it already exist?)');
    } finally {
      setCreatingGroup(false);
    }
  };

  const togglePersonal = async (on: boolean) => {
    try {
      onAccountChange(await updateAccount(account.id, { is_personal: on }));
    } catch (error) {
      console.error('Failed to update personal flag', error);
      onError('Could not change the private space setting');
    }
  };

  const visibleClusters = clusterQuery.trim()
    ? clusters.filter((c) => c.name.toLowerCase().includes(clusterQuery.trim().toLowerCase()))
    : clusters;

  const saveLook = async () => {
    setSaving(true);
    try {
      const updated = await updateAccount(account.id, {
        icon_name: look.iconName,
        color: look.color,
        icon_color: look.iconColor,
      });
      onAccountChange(updated);
      setEditingLook(false);
    } catch (error) {
      console.error('Failed to save appearance', error);
      onError('Could not save the appearance');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card id="details" title="Details" icon={<Settings2 className="w-4 h-4" />}>
      <div className="space-y-6">
        <div>
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-2">
            <Target className="w-3.5 h-3.5" /> Groups
          </h3>
          {clusters.length > 8 && <SearchField value={clusterQuery} onChange={setClusterQuery} placeholder={`Search ${clusters.length} groups…`} className="mb-2" />}
          {clusters.length === 0 ? (
            <p className="text-sm text-apple-gray-500">No groups defined yet. Create the first one below.</p>
          ) : visibleClusters.length === 0 ? (
            <p className="text-sm text-apple-gray-500">No group matches “{clusterQuery}”.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1">
              {visibleClusters.map((cluster) => {
                const on = memberIds.includes(cluster.id);
                return (
                  <button
                    key={cluster.id}
                    onClick={() => toggleCluster(cluster.id)}
                    aria-pressed={on}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      on
                        ? 'bg-primary-light text-primary border-primary'
                        : 'bg-surface text-apple-gray-600 border-apple-gray-200 hover:border-apple-gray-300'
                    }`}
                  >
                    {on && <Check className="w-3 h-3" />}
                    {cluster.name}
                  </button>
                );
              })}
            </div>
          )}
          {newGroup === null ? (
            <button onClick={() => setNewGroup('')} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
              <Plus className="w-3.5 h-3.5" /> New group
            </button>
          ) : (
            <div className="mt-3 flex items-center gap-2">
              <input
                autoFocus
                value={newGroup}
                onChange={(e) => setNewGroup(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') addGroup(); if (e.key === 'Escape') setNewGroup(null); }}
                placeholder="Name of the new group"
                className={inputClass}
              />
              <button onClick={addGroup} disabled={!newGroup.trim() || creatingGroup} className={buttonPrimary}>{creatingGroup ? '…' : 'Create'}</button>
              <button onClick={() => setNewGroup(null)} className={buttonGhost}>Cancel</button>
            </div>
          )}
        </div>

        <div>
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-2">
            <Palette className="w-3.5 h-3.5" /> Appearance
          </h3>
          {editingLook ? (
            <div className="space-y-3">
              <IconColorSelector
                iconName={look.iconName}
                color={look.color}
                iconColor={look.iconColor}
                onIconChange={(iconName) => setLook((l) => ({ ...l, iconName }))}
                onColorChange={(color) => setLook((l) => ({ ...l, color }))}
                onIconColorChange={(iconColor) => setLook((l) => ({ ...l, iconColor }))}
              />
              <div className="flex justify-end gap-2">
                <button onClick={() => setEditingLook(false)} className={buttonGhost}>Cancel</button>
                <button onClick={saveLook} disabled={saving} className={buttonPrimary}>{saving ? 'Saving…' : 'Save'}</button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}26` : undefined }}>
                <BrandIcon className="w-6 h-6" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
              </div>
              <button onClick={() => setEditingLook(true)} className="text-sm font-medium text-primary hover:underline">Change icon & colour</button>
            </div>
          )}
        </div>

        <PersonalAccountSwitch checked={!!account.is_personal} onChange={togglePersonal} id={`personal-${account.id}`} />

        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-apple-gray-400">Created</dt>
            <dd className="text-apple-gray-700 mt-0.5">{formatDate(account.created_at)}</dd>
          </div>
          <div>
            <dt className="text-apple-gray-400">Last changed</dt>
            <dd className="text-apple-gray-700 mt-0.5">{formatDate(account.updated_at)}</dd>
          </div>
        </dl>

        {onLifecycleChanged && (
          <div>
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-2">
              <Archive className="w-3.5 h-3.5" /> Archive or delete
            </h3>
            <div className="arc-life">
              <p>Not needed any more? Archive hides the account everywhere and you can restore it later. See what happens to the notes and activities first.</p>
              <button onClick={() => setLifecycleOpen(true)} className={buttonGhost}>Archive or delete…</button>
            </div>
          </div>
        )}
      </div>
      {lifecycleOpen && onLifecycleChanged && (
        <AccountLifecycleDialog accountId={account.id} accountName={account.name} onClose={() => setLifecycleOpen(false)} onChanged={onLifecycleChanged} />
      )}
    </Card>
  );
}
