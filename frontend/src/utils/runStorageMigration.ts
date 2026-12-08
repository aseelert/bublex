/** Side-effect module: imported first in main.tsx so the keys are renamed before App (and initializeLayout) loads. */
import { migrateStorageKeys } from './storageMigration';
import { runStorageMigrations } from './storage';

migrateStorageKeys();
// Then bring every saved value to its current version (utils/storage.ts), before any component reads it.
runStorageMigrations();

// Inside the native Bublex Mac app the window buttons sit over the page's top-left corner:
// mark <html> so the dock and the top bar leave room for them (styles/bubble/native-app.css).
try {
  if (/BublexApp\//.test(navigator.userAgent)) document.documentElement.setAttribute('data-native-app', 'mac');
} catch { /* ignore */ }
