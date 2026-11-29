import { app, BrowserWindow, dialog, protocol, session, shell } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localURL, openLocalLibrary } from './local-library.js';
import { dictionarySource } from './online-dictionary.js';

const root = fileURLToPath(new URL('../', import.meta.url));

app.setName('Langy Reader');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{ scheme: 'langy', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let window;
async function openWindow() {
  const browser = session.defaultSession;
  browser.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  browser.setPermissionCheckHandler(() => false);
  // Keep EPUB/PDF content and renderer requests inside the app.
  browser.webRequest.onBeforeRequest(({ url }, done) => done({
    cancel: !url.startsWith(localURL) && !url.startsWith('blob:' + localURL) && !url.startsWith('data:') && url !== 'about:blank',
  }));
  const data = join(app.getPath('userData'), 'Library');
  browser.protocol.handle('langy', await openLocalLibrary({ root, data }));
  window = new BrowserWindow({
    width: 1120, height: 780, minWidth: 480, minHeight: 420, title: 'Langy Reader',
    backgroundColor: '#f7f5ef', autoHideMenuBar: true, icon: join(root, 'src', 'assets', 'langy-icon.png'),
    webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, webviewTag: false, spellcheck: false },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(({ url }) => {
    const source = dictionarySource(url);
    if (source) void shell.openExternal(source).catch(() => {});
    return { action: 'deny' };
  });
  window.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame || !['about:blank', 'about:srcdoc'].includes(event.url)) event.preventDefault();
  });
  await window.loadURL(localURL);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(openWindow).catch((error) => {
    dialog.showErrorBox('Langy Reader could not start', error.message);
    app.quit();
  });
}
