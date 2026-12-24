// Aplikasi desktop Akses NAS: jendela sendiri ke web NAS. Tidak menyimpan password; sesi disimpan sebagai kuki seperti di browser.
const { app, BrowserWindow, shell, session, Menu, dialog, ipcMain } = require('electron'), path = require('path');
const ALAMAT = process.env.AKSES_ALAMAT || 'https://aksesnas.tail7d0759.ts.net', ASAL = new URL(ALAMAT).origin;
let w, berkas, tertunda = null, bolehTutup = false;
const kabar = k => { if (w && punya(w.webContents.getURL())) w.webContents.send('kabar', k); };
const aman = fn => async (e, ...a) => { if (!w || e.sender !== w.webContents || e.senderFrame !== w.webContents.mainFrame || !punya(e.senderFrame.url)) return { salah: 'Ditolak.' }; try { return await fn(...a); } catch (x) { kabar({ jenis: 'beres', teks: '' }); return { salah: x.message }; } };
// Tautan aksesnas://buka?p=... dari versi web. Selalu tanya dulu karena bisa dipicu situs mana pun.
async function dariTautan(u) {
  let p; try { const x = new URL(u); if (x.protocol !== 'aksesnas:') return; p = x.searchParams.get('p'); } catch { return; } if (!p || p.length > 4000) return; if (!w || !berkas) { tertunda = u; return; }
  if (w.isMinimized()) w.restore(); w.focus(); const { response } = await dialog.showMessageBox(w, { type: 'question', buttons: ['Buka', 'Batal'], defaultId: 0, cancelId: 1, message: 'Buka file ini dari NAS?', detail: p }); if (response) return;
  try { await berkas.buka(p); } catch (e) { dialog.showErrorBox('File belum bisa dibuka', e.message + '\n\nPastikan kamu sudah login di aplikasi Akses NAS.'); }
}
const cariTautan = a => a.find(x => x.startsWith('aksesnas://'));
const punya = u => { try { return new URL(u).origin === ASAL; } catch { return false; } };
const luar = u => { if (/^https:\/\//.test(u)) shell.openExternal(u); };
let keluar = false;
function buka() {
  bolehTutup = false;
  w = new BrowserWindow({ width: 1320, height: 860, minWidth: 380, minHeight: 560, backgroundColor: '#131218', title: 'Akses NAS', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  const c = w.webContents;
  c.setWindowOpenHandler(({ url }) => { luar(url); return { action: 'deny' }; });
  c.on('will-navigate', (e, url) => { if (!punya(url)) { e.preventDefault(); luar(url); } });
  c.on('did-fail-load', (_, kode, __, ___, utama) => { if (utama && kode !== -3) w.loadFile(path.join(__dirname, 'putus.html'), { query: { ke: ALAMAT } }); });
  c.on('will-prevent-unload', e => { if (dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Tetap di sini', 'Tutup'], defaultId: 0, cancelId: 0, message: 'Upload belum selesai. Tetap tutup?' }) === 1) e.preventDefault(); });
  w.on('close', async e => { if (bolehTutup || process.platform === 'darwin' && !keluar) return; e.preventDefault(); if (await berkas.belum() && dialog.showMessageBoxSync(w, { type: 'warning', buttons: ['Tunggu', 'Tutup'], defaultId: 0, cancelId: 0, message: 'Ada perubahan yang belum tersimpan ke NAS.', detail: 'Kalau ditutup, dilanjutkan saat aplikasi dibuka lagi.' }) === 0) { keluar = false; return; } bolehTutup = true; w.close(); });
  w.on('closed', () => { w = null; }); w.loadURL(ALAMAT);
}
if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on('second-instance', (_, argv) => { const t = cariTautan(argv); if (t) dariTautan(t); if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.setAsDefaultProtocolClient('aksesnas'); app.on('open-url', (e, u) => { e.preventDefault(); dariTautan(u); }); app.on('before-quit', () => { keluar = true; });
  app.whenReady().then(() => {
    berkas = require('./berkas.js')(ASAL, kabar); ipcMain.handle('buka', aman(berkas.buka)); ipcMain.handle('salin', aman((p, o) => berkas.salin(Array.isArray(p) ? p : [], o))); berkas.lanjutkan();
    const perbarui = require('./perbarui.js')(ASAL, kabar, () => { bolehTutup = keluar = true; app.quit(); }); ipcMain.handle('cek-update', aman(perbarui.cek)); ipcMain.handle('update', aman(async () => { if (await berkas.belum()) throw new Error('Tunggu perubahan file tersimpan ke NAS dulu.'); return perbarui.pasang(); }));
    app.userAgentFallback += ' AksesNAS/' + app.getVersion();
    session.defaultSession.setPermissionRequestHandler((c, izin, ok) => ok(izin === 'fullscreen' && punya(c.getURL())));
    session.defaultSession.on('will-download', (_, d) => { d.on('updated', () => { const t = d.getTotalBytes(); w?.setProgressBar(t ? d.getReceivedBytes() / t : 2); }); d.once('done', (__, st) => { w?.setProgressBar(-1); if (st === 'completed') shell.showItemInFolder(d.getSavePath()); else if (st === 'interrupted' && w) dialog.showErrorBox('Download terputus', d.getFilename()); }); });
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]) : null);
    buka(); const t = tertunda || cariTautan(process.argv); if (t) w.webContents.once('did-finish-load', () => dariTautan(t)); app.on('activate', () => { if (!w) buka(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
