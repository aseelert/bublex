import { Monitor, Moon, Sun } from 'lucide-react';
import { MODES, type ThemeMode } from '../../utils/layout/layoutManager';

const ICONS = { light: Sun, dark: Moon, system: Monitor } as const;

interface ModeToggleProps {
  value: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  /** Accessible name, e.g. "Appearance". */
  label: string;
  /** `sm` for popovers, `md` for the Settings cards. */
  size?: 'sm' | 'md';
  className?: string;
}

/** Segmented Light / Dark / System control (Settings → Appearance). */
export default function ModeToggle({ value, onChange, label, size = 'md', className = '' }: ModeToggleProps) {
  const pad = size === 'sm' ? 'px-2 py-1 text-[11px] gap-1' : 'px-3 py-1.5 text-xs gap-1.5';
  const icon = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`inline-flex p-0.5 rounded-lg bg-apple-gray-100 border border-apple-gray-200 ${className}`}
    >
      {MODES.map((m) => {
        const on = value === m.id;
        const Icon = ICONS[m.id];
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={(e) => {
              e.stopPropagation();
              onChange(m.id);
            }}
            className={`inline-flex items-center justify-center rounded-md font-medium transition-colors ${pad} ${
              on
                ? 'bg-surface text-apple-gray-900 shadow-sm ring-1 ring-apple-gray-200'
                : 'text-apple-gray-500 hover:text-apple-gray-800'
            }`}
          >
            <Icon className={icon} />
            {m.label}
          </button>
        );
      })}
    </div>
  );
}
