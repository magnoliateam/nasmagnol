// Aplikasi desktop Akses NAS: jendela sendiri ke web NAS. Tidak menyimpan password; sesi disimpan sebagai kuki seperti di browser.
const { app, BrowserWindow, shell, session, Menu, dialog } = require('electron'), path = require('path');
const ALAMAT = process.env.AKSES_ALAMAT || 'https://aksesnas.tail7d0759.ts.net', ASAL = new URL(ALAMAT).origin;
let w;
const punya = u => { try { return new URL(u).origin === ASAL; } catch { return false; } };
const luar = u => { if (/^https:\/\//.test(u)) shell.openExternal(u); };
function buka() {
  w = new BrowserWindow({ width: 1320, height: 860, minWidth: 380, minHeight: 560, backgroundColor: '#131218', title: 'Akses NAS', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  const c = w.webContents;
  c.setWindowOpenHandler(({ url }) => { luar(url); return { action: 'deny' }; });
  c.on('will-navigate', (e, url) => { if (!punya(url)) { e.preventDefault(); luar(url); } });
  c.on('did-fail-load', (_, kode, __, ___, utama) => { if (utama && kode !== -3) w.loadFile(path.join(__dirname, 'putus.html'), { query: { ke: ALAMAT } }); });
  c.on('will-prevent-unload', e => { if (dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Tetap di sini', 'Tutup'], defaultId: 0, cancelId: 0, message: 'Upload belum selesai. Tetap tutup?' }) === 1) e.preventDefault(); });
  w.on('closed', () => { w = null; }); w.loadURL(ALAMAT);
}
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on('second-instance', () => { if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(() => {
    app.userAgentFallback += ' AksesNAS/' + app.getVersion();
    session.defaultSession.setPermissionRequestHandler((c, izin, ok) => ok(izin === 'fullscreen' && punya(c.getURL())));
    session.defaultSession.on('will-download', (_, d) => { d.on('updated', () => { const t = d.getTotalBytes(); w?.setProgressBar(t ? d.getReceivedBytes() / t : 2); }); d.once('done', (__, st) => { w?.setProgressBar(-1); if (st === 'completed') shell.showItemInFolder(d.getSavePath()); else if (st === 'interrupted' && w) dialog.showErrorBox('Download terputus', d.getFilename()); }); });
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]) : null);
    buka(); app.on('activate', () => { if (!w) buka(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
