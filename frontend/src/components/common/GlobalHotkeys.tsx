/**
 * The app-wide shortcuts and the two dialogs they open: the command palette (Cmd/Ctrl+K) and the
 * shortcut cheat-sheet (?). Rendered once inside the router (App.tsx). Page shortcuts are added by the pages.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHotkey } from '../../hooks/useHotkeys';
import { useLayoutContext } from '../../contexts/LayoutContext';
import CommandPalette from './CommandPalette';
import ShortcutSheet from './ShortcutSheet';
import { installSuggestTab } from '../../utils/suggest/suggestTab';

export default function GlobalHotkeys() {
  const navigate = useNavigate();
  const { toggleMode } = useLayoutContext();
  const [palette, setPalette] = useState(false);
  const [sheet, setSheet] = useState(false);

  useHotkey({ combo: 'mod+k', description: 'Open the command palette', group: 'Everywhere', allowInInput: true, handler: () => { setSheet(false); setPalette(true); } });
  useHotkey({ combo: '?', description: 'Show the keyboard shortcuts', group: 'Everywhere', handler: () => { setPalette(false); setSheet(true); } });
  // The page binds "/" to its own search field; everywhere else it opens Search
  useHotkey({ combo: '/', description: 'Go to search', group: 'Everywhere', handler: () => navigate('/search') });
  useHotkey({ combo: 'mod+shift+l', description: 'Switch light / dark mode', group: 'Everywhere', allowInInput: true, handler: () => toggleMode() });

  useEffect(() => {
    const open = () => { setPalette(false); setSheet(true); };
    window.addEventListener('bublex:show-shortcuts', open);
    return () => window.removeEventListener('bublex:show-shortcuts', open);
  }, []);

  useEffect(() => installSuggestTab(), []);

  return (
    <>
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {sheet && <ShortcutSheet onClose={() => setSheet(false)} />}
    </>
  );
}
