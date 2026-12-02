import { useEffect, useState, type ReactNode } from 'react';
import { isDarkMode, pastelAvatar } from '../../../utils/bubbleAvatar';

/** True while <html data-layout="bubble"> is set. Reads the attribute so it also works without a LayoutProvider (tests). */
export function useIsBubble(): boolean {
  const read = () => typeof document !== 'undefined' && document.documentElement.dataset.layout === 'bubble';
  const [bubble, setBubble] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setBubble(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-layout'] });
    return () => obs.disconnect();
  }, []);
  return bubble;
}

// Primary call-to-action used in section headers ("New account", "Add prompt", ...).
export const primaryActionClass =
  'flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

// Secondary header action (export, refresh, ...).
export const secondaryActionClass =
  'flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-700 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Pill next to the title: a count, a connection status, ... */
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/**
 * Shared title block for every Settings section, so they all read the same.
 * Bubble: 34px display title + subtitle on the left, status pill and actions on the right.
 * A trailing "(12)" or "(3 / 12)" in a text title becomes the pill.
 */
export function SectionHeader({ title, description, badge, actions, className = '' }: SectionHeaderProps) {
  const bubble = useIsBubble();
  if (bubble) {
    let heading = title;
    let pill = badge;
    if (!badge && typeof title === 'string') {
      const m = title.match(/^(.*?)\s*\(([^()]+)\)$/);
      if (m) {
        heading = m[1];
        pill = <span className="bx-count">{m[2]}</span>;
      }
    }
    return (
      <div className={`bx-ph ${className}`}>
        <div className="bx-ph-tx">
          <h2 className="text-xl font-semibold text-apple-gray-900">{heading}</h2>
          {description && <p>{description}</p>}
        </div>
        {(pill || actions) && (
          <div className="bx-ph-act">
            {pill}
            {actions}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className={`flex flex-wrap items-start gap-x-4 gap-y-3 ${className}`}>
      <div className="min-w-0 flex-1 basis-[20rem]">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-semibold text-apple-gray-900">{title}</h2>
          {badge}
        </div>
        {description && <p className="text-sm text-apple-gray-500 mt-1">{description}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2 flex-shrink-0">{actions}</div>}
    </div>
  );
}

/** Round initials avatar (Bubble only): the pastel colour of the name, as everywhere else (same name, same colour). */
export function InitialsAvatar({ name }: { name: string; color?: string | null }) {
  const bubble = useIsBubble();
  if (!bubble) return null;
  const words = name.trim().split(/\s+/).filter(Boolean);
  const text = ((words[0]?.[0] ?? '?') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  const { background, color } = pastelAvatar(name, isDarkMode());
  return (
    <span className="bx-av" style={{ background, color }} aria-hidden="true">
      {text}
    </span>
  );
}

/** Bubble: pastel count tiles above a list. Renders nothing in Insights. */
export function StatTiles({ items }: { items: Array<{ label: string; value: ReactNode; tone?: 'acc' | 'sun' | 'mint' | 'sky' | 'lilac' }> }) {
  const bubble = useIsBubble();
  if (!bubble) return null;
  return (
    <div className="bx-tiles">
      {items.map((it) => (
        <div key={it.label} className={`bx-tile bx-tile--${it.tone ?? 'acc'}`}>
          <b>{it.value}</b>
          <span>{it.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Shows the first `limit` chips and a "+N" chip that expands the rest (Bubble); everything in Insights. */
export function ExpandableChips({ items, limit = 6 }: { items: ReactNode[]; limit?: number }) {
  const bubble = useIsBubble();
  const [open, setOpen] = useState(false);
  if (!bubble || open || items.length <= limit + 1) {
    return (
      <>
        {items}
        {bubble && open && items.length > limit + 1 && (
          <button type="button" className="bx-more" onClick={() => setOpen(false)}>Show less</button>
        )}
      </>
    );
  }
  return (
    <>
      {items.slice(0, limit)}
      <button type="button" className="bx-more" onClick={() => setOpen(true)}>+{items.length - limit} more</button>
    </>
  );
}

/** Bubble edit sheets: the title ("Edit BLUEFIELD ENERGY"). Renders nothing in Insights. */
export function SheetTitle({ children }: { children: ReactNode }) {
  const bubble = useIsBubble();
  if (!bubble) return null;
  return <h3 className="bx-sheet-title">{children}</h3>;
}

/**
 * Bubble edit sheets: archive (reversible, primary) and delete permanently (red) at the bottom.
 * Without `onArchive` only the delete block shows. Renders nothing in Insights.
 */
export function DangerZone({ what, onDelete, onArchive }: { what: string; onDelete: () => void; onArchive?: () => void }) {
  const bubble = useIsBubble();
  if (!bubble) return null;
  return (
    <>
      {onArchive && (
        <div className="bx-danger bx-danger--archive">
          <div>
            <b>Archive this {what}</b>
            <small>Hides it everywhere. You can restore it any time under Settings, Archive.</small>
          </div>
          <button type="button" onClick={onArchive}>Archive {what}</button>
        </div>
      )}
      <div className="bx-danger">
        <div>
          <b>Delete this {what} permanently</b>
          <small>You will be asked to confirm. This cannot be undone.</small>
        </div>
        <button type="button" onClick={onDelete}>Delete permanently</button>
      </div>
    </>
  );
}

export default SectionHeader;
