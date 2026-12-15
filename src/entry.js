import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import './styles.css';
import './menus.css';
import './demo-player.js';
import { setInterfaceLanguage } from './i18n.js';
import { authenticationGate } from './auth.js';
import { startup } from './startup.js';
import { readerModule, readerModuleReady } from './reader-module.js';

// Install recovery before the main chunk is needed, even if its first load fails.
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/service-worker.js', { type: 'module' }).catch(() => {});
try {
  const saved = JSON.parse(localStorage.getItem('langy-settings-v1') || '{}').uiLanguage;
  if (saved && saved !== 'en') void setInterfaceLanguage(saved);
} catch { /* Sign-in must also work without local storage. */ }
startup.start('Checking your sign-in…');
try {
  await authenticationGate(startup.finish);
  startup.start('Loading the reader…');
  await readerModule(() => import('./main.js'));
  if (!location.hash.startsWith('#read/')) readerModuleReady();
} catch (error) { startup.fail(error); }
