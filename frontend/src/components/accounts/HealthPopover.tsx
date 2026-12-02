import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { updateAccountHealthSettings } from '../../services/api/accounts.api';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import {
  CADENCE_PRESETS, HEALTH_LABEL, RESET_HEALTH, SNOOZE_PRESETS, formatDe, hasManualSettings, healthTooltip, isoInDays, levelPatch,
  type AccountHealth, type HealthSettingsPatch, type OverrideLevel,
} from '../../utils/account/accountHealth';

export interface HealthTarget { id: number; name: string; health?: AccountHealth; x: number; y: number }

/**
 * Manual health settings of one account: expected contact rhythm, snooze, manual level, back to automatic.
 * Opened from a Home bubble (right-click, long-press or the "..." button), the sidebar dot or the account page.
 * Every choice saves at once and returns the new health through ``onChanged``.
 */
export default function HealthPopover({ target, onClose, onChanged }: { target: HealthTarget; onClose: () => void; onChanged: (id: number, h: AccountHealth) => void }) {
  const { id, name, health } = target;
  const manual = health?.manual;
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [custom, setCustom] = useState(manual?.cadence_days && !CADENCE_PRESETS.includes(manual.cadence_days) ? String(manual.cadence_days) : '');
  const [level, setLevel] = useState<OverrideLevel>(manual?.override_level ?? 'good');
  const [until, setUntil] = useState(manual?.override_until ?? '');
  const [note, setNote] = useState(manual?.note ?? '');
  const [pos, setPos] = useState({ left: target.x, top: target.y });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(target.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(target.y, window.innerHeight - r.height - 8)) });
  }, [target.x, target.y]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [onClose]);

  const save = async (patch: HealthSettingsPatch, close = true) => {
    setBusy(true); setError('');
    try {
      onChanged(id, await updateAccountHealthSettings(id, patch));
      if (close) onClose();
    } catch (e: any) {
      setError(e?.response?.data?.detail ? String(e.response.data.detail) : 'Could not save');
    } finally { setBusy(false); }
  };
  const customDays = Number(custom);
  const customOk = Number.isInteger(customDays) && customDays >= 7 && customDays <= 730;

  return createPortal(
    <div ref={ref} className="bx-hpop" style={pos} role="dialog" aria-label="Account health settings" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
      <div className="bx-hpop-h">
        <b className={ACCOUNT_NAME_CLASS}>{name}</b>
        {health && <small>{healthTooltip(health)}</small>}
        {health?.auto_level && health.auto_level !== health.level && <small>Automatic: {HEALTH_LABEL[health.auto_level]}</small>}
      </div>

      <div className="bx-hpop-s">Quiet is normal: expect contact every</div>
      <div className="bx-hpop-row">
        {CADENCE_PRESETS.map((d) => (
          <button key={d} type="button" disabled={busy} className={manual?.cadence_days === d ? 'on' : ''} onClick={() => save({ cadence_days: d })}>{d} days</button>
        ))}
        <span className="bx-hpop-cus">
          <input type="number" min={7} max={730} placeholder="days" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Custom days" />
          <button type="button" disabled={busy || !customOk} onClick={() => save({ cadence_days: customDays })}>Set</button>
        </span>
      </div>

      <div className="bx-hpop-s">Snooze (no risk colour, no quiet-account entry)</div>
      <div className="bx-hpop-row">
        {SNOOZE_PRESETS.map((p) => (
          <button key={p.days} type="button" disabled={busy} onClick={() => save({ snooze_until: isoInDays(p.days) })}>{p.label}</button>
        ))}
      </div>
      {manual?.snooze_until && <div className="bx-hpop-n">Snoozed until {formatDe(manual.snooze_until)}</div>}

      <div className="bx-hpop-s">Set level</div>
      <div className="bx-hpop-row">
        {(['good', 'watch', 'risk'] as OverrideLevel[]).map((l) => (
          <button key={l} type="button" className={`h-${l}${level === l ? ' on' : ''}`} onClick={() => setLevel(l)}>{HEALTH_LABEL[l]}</button>
        ))}
      </div>
      <div className="bx-hpop-row">
        <label>until <input type="date" min={isoInDays(0)} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
        <input className="grow" type="text" maxLength={500} placeholder="Why (note)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="bx-hpop-row">
        <button type="button" className="pri" disabled={busy} onClick={() => save(levelPatch(level, until, note))}>Set {HEALTH_LABEL[level]}{until ? ` until ${formatDe(until)}` : ' until removed'}</button>
      </div>

      {error && <div className="bx-hpop-err" role="alert">{error}</div>}
      <div className="bx-hpop-f">
        <button type="button" disabled={busy || !hasManualSettings(health)} onClick={() => save(RESET_HEALTH)}>Back to automatic</button>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>,
    document.body,
  );
}
