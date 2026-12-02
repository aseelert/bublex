/**
 * Quick Switcher Hook
 * ===================
 * 
 * Global hook for managing Quick Switcher state and keyboard shortcuts.
 * 
 * Usage:
 *   const { isOpen, open, close } = useQuickSwitcher();
 */

import { useState, useEffect } from 'react';

export function useQuickSwitcher() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+K or Ctrl+K to open
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return {
    isOpen,
    open: () => setIsOpen(true),
    close: () => setIsOpen(false),
  };
}