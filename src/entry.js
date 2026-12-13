import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-600.css';
import './styles.css';
import { authenticationGate } from './auth.js';
import { accountPanel } from './ui-accounts.js';
import { startup } from './startup.js';
import { readerModule, readerModuleReady } from './reader-module.js';

// Install recovery before the main chunk is needed, even if its first load fails.
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/service-worker.js', { type: 'module' }).catch(() => {});
startup.start('Checking your sign-in…');
try {
  const session = await authenticationGate();
  startup.start('Loading the reader…');
  if (session.enabled) accountPanel(session);
  await readerModule(() => import('./main.js'));
  if (!location.hash.startsWith('#read/')) readerModuleReady();
} catch (error) { startup.fail(error); }
