import { Moon, Sun } from 'lucide-react';
import { useLayoutContext } from '../../contexts/LayoutContext';

/** The light / dark switch in the dock. Light, Dark or System is chosen in Settings → Appearance. */
export default function ModeQuickToggle() {
  const { resolvedMode, toggleMode } = useLayoutContext();
  const isDark = resolvedMode === 'dark';
  return (
    <button
      type="button"
      onClick={toggleMode}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="topnav-tool"
    >
      {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      <span className="bx-tool-label">{isDark ? 'Light mode' : 'Dark mode'}</span>
    </button>
  );
}
