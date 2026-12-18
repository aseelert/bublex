/**
 * Settings → Admin → Features: the feature switches, one tab per area (featureAreas.ts).
 * The search above the tabs looks through every tab and marks each hit with its tab; All / On / Off /
 * Changed from default filter the open tab (or the search hits). The open tab is kept in `?area=`.
 * Links (featuresLink.ts) fill the search and open the tab that holds the feature.
 */
import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { setFeatureFlag, getFeatureFlags, type FeatureFlag } from '../../../services/api/admin.api';
import { reindexNotes } from '../../../services/api/index-health.api';
import { getMcpStatus, type McpStatus } from '../../../services/api/mcp.api';
import AiBubbles from '../../common/AiBubbles';
import { SettingsTabs, SettingsTabPanel, useSettingsTab } from '../SettingsTabs';
import {
  FEATURE_AREA_IDS,
  PINNED,
  areaCounts,
  areaLabel,
  areaOf,
  areaOfKey,
  featuresInTabOrder,
  featuresOfArea,
  filterFeatures,
  isChanged,
  type FeatureShow,
} from '../../../utils/settings/featureAreas';

/** The switches that turn search by meaning back on (#114): after either, the row offers "Index missing". */
const VECTOR_SWITCHES = ['ai', 'vector_store'];
const mcpNum = (n: number) => n.toLocaleString('en-US');
const SHOW: { id: FeatureShow; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
  { id: 'changed', label: 'Changed from default' },
];

export interface FeatureSwitchesTarget { key: string; feature: string }

interface Props {
  features: FeatureFlag[];
  setFeatures: (next: FeatureFlag[] | ((prev: FeatureFlag[]) => FeatureFlag[])) => void;
  loadError: boolean;
  onError: (message: string) => void;
  /** A link to the Features card: fill the search and open the tab of the feature. */
  target?: FeatureSwitchesTarget | null;
}

export function FeatureSwitches({ features, setFeatures, loadError, onError, target = null }: Props) {
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<FeatureShow>('all');
  const [area, setArea] = useSettingsTab({ scope: 'admin-features', tabs: FEATURE_AREA_IDS, defaultTab: 'ai', param: 'area' });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // Search by meaning switched on again (#114): offer the existing "Index missing" job in that row
  const [reindexOffer, setReindexOffer] = useState<{ key: string; message: string | null; busy: boolean } | null>(null);
  // What the switches mean for assistants: the tools offered over MCP and what the tool list costs in tokens
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [reconnectKey, setReconnectKey] = useState<string | null>(null);

  useEffect(() => { getMcpStatus().then(setMcp).catch(() => setMcp(null)); }, []);

  // A link (#117): the search gets the text, the tab that holds the feature opens once the list is there
  useEffect(() => { if (target) setQuery(target.feature); }, [target]);
  const loaded = features.length > 0;
  useEffect(() => {
    if (!target || !loaded) return;
    const holder = areaOfKey(features, target.feature);
    if (holder) setArea(holder);
    // only when the link changes or the list first arrives, not on every switch
  }, [target, loaded]);

  const toggle = async (feature: FeatureFlag) => {
    setBusyKey(feature.key);
    try {
      const updated = await setFeatureFlag(feature.key, !feature.enabled);
      setFeatures((prev) => prev.map((f) => (f.key === updated.key ? updated : f)));
      if ((updated.mcp_tools ?? 0) > 0) {
        // the switch decides MCP tools: other switches' "offered" numbers and the totals change with it
        setReconnectKey(updated.key);
        getFeatureFlags().then(setFeatures).catch(() => undefined);
        getMcpStatus().then(setMcp).catch(() => undefined);
      } else {
        setReconnectKey(null);
      }
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
      setReindexOffer(VECTOR_SWITCHES.includes(updated.key) && updated.enabled ? { key: updated.key, message: null, busy: false } : null);
    } catch {
      onError('Could not change the feature. Feature flags need migration 0002 to be applied.');
    } finally {
      setBusyKey(null);
    }
  };

  const indexMissing = async () => {
    if (!reindexOffer) return;
    setReindexOffer({ ...reindexOffer, busy: true });
    try {
      const { queued } = await reindexNotes('missing');
      setReindexOffer({ ...reindexOffer, busy: false, message: `${queued} note${queued === 1 ? '' : 's'} queued for the search index.` });
    } catch {
      setReindexOffer({ ...reindexOffer, busy: false, message: 'Could not queue the notes (is the vector store available?).' });
    }
  };

  const searching = query.trim().length > 0;
  const counts = useMemo(() => areaCounts(features), [features]);
  const filtered = useMemo(() => filterFeatures(features, query, show), [features, query, show]);
  const rows = useMemo(() => (searching ? featuresInTabOrder(filtered) : featuresOfArea(filtered, area)), [searching, filtered, area]);
  const changedTotal = useMemo(() => features.filter(isChanged).length, [features]);
  const aiOn = features.find((f) => f.key === 'ai')?.enabled ?? true;
  // With a filter and no hits in this tab: the tabs that have some
  const elsewhere = useMemo(() => {
    if (searching || rows.length > 0 || show === 'all') return [];
    return counts.map((c) => ({ ...c, hits: featuresOfArea(filtered, c.id).length })).filter((c) => c.hits > 0);
  }, [searching, rows.length, show, counts, filtered]);

  const openTab = (id: string) => {
    setQuery('');
    setArea(id);
  };

  const featureRow = (feature: FeatureFlag) => {
    const pinned = PINNED[areaOf(feature)] === feature.key;
    const needsAi = !aiOn && areaOf(feature) === 'ai' && feature.key !== 'ai';
    return (
      <div key={feature.key} className={`bz-frow ${pinned ? 'bx-fs-master' : ''}`} data-testid={`feature-row-${feature.key}`}>
        <div className="bz-tx">
          <div className="bz-chips">
            <b>{feature.label}</b>
            {pinned && <span className="bz-chip bx-fs-main">main switch</span>}
            {searching && (
              <button type="button" className="bz-chip bx-fs-tabchip" onClick={() => openTab(areaOf(feature))} title={`Open the tab ${areaLabel(areaOf(feature))}`}>
                {areaLabel(areaOf(feature))}
              </button>
            )}
            {feature.issue && <span className="bz-chip bz-chip-soft">{feature.issue}</span>}
            {feature.requires_db && <span className="bz-chip bz-chip-sky">needs database change</span>}
            {feature.overridden && <span className="bz-chip bz-chip-butter">overridden (default: {feature.default ? 'on' : 'off'})</span>}
            {(feature.mcp_tools ?? 0) > 0 && (
              <span
                className={`bz-chip bz-chip-mcp ${feature.mcp_tools_offered ? 'on' : ''}`}
                data-testid={`feature-mcp-${feature.key}`}
                title={
                  feature.mcp_tools_offered
                    ? `Assistants are offered ${feature.mcp_tools_offered} of these tools now. Switched off, the tool list gets about ${mcpNum(feature.mcp_tokens ?? 0)} tokens shorter.`
                    : `None of these tools is offered now. Switched on (with the other switches they need), the tool list gets about ${mcpNum(feature.mcp_tokens ?? 0)} tokens longer.`
                }
              >
                {feature.mcp_tools} MCP {feature.mcp_tools === 1 ? 'tool' : 'tools'} · about {mcpNum(feature.mcp_tokens ?? 0)} tokens
              </span>
            )}
          </div>
          <small>{feature.description}</small>
          {needsAi && <small className="bz-reconnect">No effect while AI is off. Switch AI on first.</small>}
          {reconnectKey === feature.key && (
            <small className="bz-reconnect" data-testid="feature-reconnect">Assistants read the tool list when they connect. Reconnect them (or start a new chat) to see this change.</small>
          )}
          {reindexOffer?.key === feature.key && (
            <small className="block mt-1 text-apple-gray-700" data-testid="reindex-offer">
              Search by meaning is on: the notes written meanwhile are being indexed.{' '}
              {reindexOffer.message ?? (
                <button type="button" className="text-primary font-medium hover:underline" disabled={reindexOffer.busy} onClick={indexMissing}>
                  {reindexOffer.busy ? 'Queuing…' : 'Index missing notes too'}
                </button>
              )}
            </small>
          )}
        </div>
        <span className={`bz-onoff ${feature.enabled ? 'on' : ''}`}>{feature.enabled ? 'On' : 'Off'}</span>
        <button
          type="button"
          role="switch"
          aria-checked={feature.enabled}
          aria-label={`${feature.label}: ${feature.enabled ? 'enabled' : 'disabled'}`}
          disabled={busyKey === feature.key}
          onClick={() => toggle(feature)}
          className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${feature.enabled ? 'bg-primary' : 'bg-apple-gray-300'}`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${feature.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </button>
      </div>
    );
  };

  return (
    <div className="bz-card bx-fs" id="admin-features">
      <div className="bz-card-h">
        <h3 id="sc-feature-switches">Features</h3>
        <span className="bz-cnt">{features.filter((f) => f.enabled).length} of {features.length} on</span>
      </div>
      <p className="bz-sub">Turn newer features on or off, one tab per area. Defaults apply until you change a switch; switching back to the default clears the override.</p>
      {mcp && mcp.tokens_offered != null && (
        <p className="bz-sub bz-mcp-cost" data-testid="admin-mcp-cost">
          Assistants (MCP clients and the AI Bubbler) are offered <b>{mcp.tools.length} tools, about {mcpNum(mcp.tokens_offered)} tokens</b> for the tool list.
          {(mcp.hidden_tools?.length ?? 0) > 0 && <> Switches that are off keep {mcp.hidden_tools?.length} tools (about {mcpNum(mcp.tokens_hidden ?? 0)} tokens) out of it.</>}
          {' '}A switch with tools shows how many it decides; a tool that needs two switches is counted at both.
        </p>
      )}
      <div className="bz-toolbar">
        <div className="bz-search">
          <Search className="w-4 h-4" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search all tabs: features, areas or issue numbers…"
            aria-label="Search features"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} title="Clear" aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>
          )}
        </div>
        <div className="bz-seg" role="group" aria-label="Show features">
          {SHOW.map((v) => (
            <button key={v.id} type="button" aria-pressed={show === v.id} className={show === v.id ? 'on' : ''} onClick={() => setShow(v.id)}>
              {v.label}
              {v.id === 'changed' && changedTotal > 0 && <span className="bx-fs-n">{changedTotal}</span>}
            </button>
          ))}
        </div>
      </div>
      <SettingsTabs
        label="Feature areas"
        idPrefix="admin-features"
        className="bx-fs-tabs"
        dimmed={searching}
        active={area}
        onChange={openTab}
        tabs={counts.map((c) => ({
          id: c.id,
          label: c.label,
          count: `${c.on} of ${c.total}`,
          title: `${c.on} of ${c.total} on${c.changed ? `, ${c.changed} changed from default` : ''}`,
        }))}
      />
      <SettingsTabPanel idPrefix="admin-features" active={area} className="bx-fs-panel">
        {searching && (
          <p className="bx-fs-hits" data-testid="features-search-hits">
            {rows.length === 0 ? 'No feature in any tab matches.' : `${rows.length} ${rows.length === 1 ? 'match' : 'matches'} in all tabs.`}
          </p>
        )}
        {rows.map(featureRow)}
        {!loaded && !loadError && <AiBubbles variant="field" label="Loading the features…" />}
        {loaded && !searching && rows.length === 0 && (
          <div className="bz-empty">
            No switch in {areaLabel(area)} is {show === 'on' ? 'on' : show === 'off' ? 'off' : 'changed from its default'}.
            {elsewhere.length > 0 && (
              <span className="bx-fs-else">
                {' '}See{' '}
                {elsewhere.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ', '}
                    <button type="button" className="bx-fs-link" onClick={() => setArea(c.id)}>{c.label} ({c.hits})</button>
                  </span>
                ))}
                .
              </span>
            )}
          </div>
        )}
      </SettingsTabPanel>
    </div>
  );
}
