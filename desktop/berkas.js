// Buka file NAS di program bawaan komputer, simpan balik kalau diubah, dan salin file ke clipboard komputer.
// Kalau drive NAS sudah terpasang (di rumah), file dibuka langsung dari drive tanpa download.
const { app, session, shell, powerSaveBlocker } = require('electron'), fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto'), { execFile } = require('child_process'), { promisify } = require('util'), ambilFile = require('./unduh.js');
const lari = promisify(execFile), WIN = process.platform === 'win32';
// Program/skrip tidak pernah dijalankan otomatis, cuma ditunjukkan di folder.
const BAHAYA = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|scr|pif|cpl|lnk|url|reg|jar|chm|scf|application|appref-ms|app|command|tool|sh|zsh|bash|terminal|workflow|scpt|applescript|pkg|mpkg|dmg|iso|img|vhdx?|webloc|fileloc|inetloc|settingcontent-ms|library-ms|search-ms|py|pyw|pyz|jnlp|rdp|appinstaller|msix|xll|ade|adp|desktop)$/i;
module.exports = (ASAL, kabar) => {
  const DIR = path.join(app.getPath('userData'), 'berkas'), TEMP = path.join(app.getPath('temp'), 'Akses NAS');
  const ambil = async (p, o = {}) => { const r = await session.defaultSession.fetch(ASAL + p, { ...o, credentials: 'include', headers: { 'X-Akses': '1', ...o.headers } }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'NAS tidak menjawab.'); return r; };
  const api = async (p, isi) => (await ambil('/api/' + p, isi ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isi) } : {})).json(), qs = encodeURIComponent;

  /* ---- drive NAS yang sudah terpasang ---- */
  let peta = null, petaW = 0;
  async function drive() {
    if (peta && Date.now() - petaW < 60000) return peta; peta = new Map(); petaW = Date.now();
    try {
      if (WIN) { const { stdout } = await lari('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-SmbMapping | Where-Object Status -eq 'OK' | ForEach-Object { $_.LocalPath + '|' + $_.RemotePath }"], { timeout: 8000, windowsHide: true }); for (const b of stdout.split(/\r?\n/)) { const [l, r] = b.split('|'); const m = /^\\\\[^\\]+\\([^\\]+)$/.exec(r || ''); if (m && /^[A-Z]:$/i.test(l) && !peta.has(m[1].toLowerCase())) peta.set(m[1].toLowerCase(), l + '\\'); } }
      else for (const n of await fsp.readdir('/Volumes')) peta.set(n.toLowerCase(), '/Volumes/' + n);
    } catch { } return peta;
  }
  async function lokal(i) {
    if (!i.share || !Array.isArray(i.jalur) || i.jalur.some(x => !x || x === '.' || x === '..' || /[\\/]/.test(x) || WIN && /[:*?"<>|]/.test(x))) return null;
    const akar = (await drive()).get(i.share.toLowerCase()); if (!akar) return null; const f = path.join(akar, ...i.jalur);
    const st = await Promise.race([fsp.stat(f).catch(() => null), new Promise(o => setTimeout(o, 3000, null))]);
    return st && st.isDirectory() === i.dir && (i.dir || st.size === i.ukuran && Math.abs(st.mtimeMs - i.w) < 2500) ? f : null;
  }

  /* ---- download ---- */
  // Pakai fetch bawaan Node, bukan Chromium: Chromium menyatukan semua permintaan ke satu sambungan, jadi tidak lebih cepat.
  const lagi = new Set();
  async function unduh(p, tuju, info, maju, jalur) {
    if (lagi.has(tuju)) throw new Error('File ini masih disalin, tunggu sebentar.'); lagi.add(tuju);
    const u = ASAL + '/unduh?p=' + qs(p), awas = powerSaveBlocker.start('prevent-app-suspension');
    try { await ambilFile(async (h, signal) => { const [k] = await session.defaultSession.cookies.get({ url: ASAL, name: 'nas' }); return fetch(u, { headers: { ...h, 'X-Akses': '1', Cookie: 'nas=' + (k?.value || '') }, signal, redirect: 'error' }); }, tuju, info, maju, { jalur }); } finally { powerSaveBlocker.stop(awas); lagi.delete(tuju); }
  }
  const terpakai = async f => { for (const x of [f, f + '.sebagian']) { const st = await fsp.stat(x).catch(() => null); if (st) return Math.min(st.size, (st.blocks || 0) * 512); } return 0; };
  const hitung = (teks, total) => { let n = 0, w = 0; return c => { n += c; if (Date.now() - w > 200) { w = Date.now(); kabar({ jenis: 'maju', teks, sudah: n, total }); } }; };
  const namaAman = n => { const x = n.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '_'); return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x) ? '_' + x : x; };

  /* ---- simpan balik ---- */
  const jaga = new Map(), rekam = d => path.join(d, 'catatan.json');
  async function simpanBalik(r) {
    if (r.jalan) return; r.jalan = true;
    try {
      const st = await fsp.stat(r.file); if (Math.abs(st.mtimeMs - r.lokalW) < 1 && st.size === r.lokalU) return;
      const isi = await fsp.open(r.file, 'r'); const potongInduk = r.p.split('/').slice(0, -1).join('/'), nama = r.p.split('/').pop();
      try {
        kabar({ jenis: 'maju', teks: 'Menyimpan ' + nama + ' ke NAS', sudah: 0, total: st.size });
        const u = await api('unggah/mulai', { p: potongInduk, nama, ukuran: st.size }); let ada = 0;
        while (ada < st.size) { const b = Buffer.alloc(Math.min(u.potong, st.size - ada)); let n = 0; while (n < b.length) { const { bytesRead } = await isi.read(b, n, b.length - n, ada + n); if (!bytesRead) throw new Error('File masih berubah.'); n += bytesRead; } let j; for (let i = 0; ; i++) try { j = await (await ambil(`/api/unggah?id=${u.id}&dari=${ada}`, { method: 'PUT', body: b })).json(); break; } catch (e) { if (i >= 4) throw e; await new Promise(o => setTimeout(o, 1500 * 2 ** i)); } ada = j.ada; kabar({ jenis: 'maju', teks: 'Menyimpan ' + nama + ' ke NAS', sudah: ada, total: st.size }); }
        const h = await api('unggah/selesai', { id: u.id, timpa: { w: r.w, ukuran: r.ukuran } });
        Object.assign(r, { p: h.p, w: h.w, ukuran: h.ukuran, lokalW: st.mtimeMs, lokalU: st.size, gagal: 0 }); await catat(r);
        kabar({ jenis: h.bentrok ? 'salah' : 'beres', teks: h.bentrok ? `File di NAS sudah diubah orang lain. Versi kamu disimpan sebagai ${h.nama}.` : nama + ' tersimpan ke NAS' });
      } finally { await isi.close(); }
    } catch (e) { if (e.code === 'ENOENT') return; r.gagal = (r.gagal || 0) + 1; r.coba = Date.now() + Math.min(3e5, 5000 * 2 ** r.gagal); kabar({ jenis: 'salah', teks: `${path.basename(r.file)} belum tersimpan ke NAS: ${e.message} Dicoba lagi otomatis.` }); } finally { r.jalan = false; }
  }
  const catat = r => fsp.writeFile(rekam(path.dirname(r.file)), JSON.stringify({ p: r.p, w: r.w, ukuran: r.ukuran, file: path.basename(r.file), lokalW: r.lokalW, lokalU: r.lokalU, dibuka: Date.now() }));
  function awasi(r) { if (jaga.has(r.file)) return; jaga.set(r.file, r); }
  // Tiap 2 detik: kalau file berubah dan sudah tenang, simpan balik ke NAS.
  setInterval(async () => { for (const r of jaga.values()) { if (r.jalan || r.coba > Date.now()) continue; const st = await fsp.stat(r.file).catch(() => null); if (!st) continue; const s = st.size + ':' + st.mtimeMs, beda = Math.abs(st.mtimeMs - r.lokalW) >= 1 || st.size !== r.lokalU; if (beda && r.lalu === s) simpanBalik(r); r.lalu = s; } }, 2000);
  const berubah = async r => { const st = await fsp.stat(r.file).catch(() => null); return !!st && (Math.abs(st.mtimeMs - r.lokalW) >= 1 || st.size !== r.lokalU); };
  // Perubahan yang belum sempat tersimpan sebelum aplikasi ditutup dilanjutkan; salinan lama yang tidak berubah dibersihkan setelah 14 hari.
  async function lanjutkan() { for (const n of await fsp.readdir(TEMP).catch(() => [])) { const d = path.join(TEMP, n), st = await fsp.stat(d).catch(() => null); if (st && Date.now() - st.mtimeMs > 3 * 864e5) await fsp.rm(d, { recursive: true, force: true }).catch(() => { }); }
    for (const n of await fsp.readdir(DIR).catch(() => [])) try { const d = path.join(DIR, n), c = JSON.parse(await fsp.readFile(rekam(d), 'utf8')), r = { ...c, file: path.join(d, path.basename(c.file)) }; if (await berubah(r)) awasi(r); else if (Date.now() - c.dibuka > 14 * 864e5) await fsp.rm(d, { recursive: true, force: true }); } catch { } }

  async function buka(p) {
    const i = await api('lokal?p=' + qs(p)); if (i.dir) return; let f = await lokal(i), sementara = false;
    if (!f) {
      sementara = true; const d = path.join(DIR, crypto.createHash('sha256').update(p).digest('hex').slice(0, 16)); f = path.join(d, namaAman(i.nama)); let r = jaga.get(f) || await fsp.readFile(rekam(d), 'utf8').then(x => ({ ...JSON.parse(x), file: f }), () => null);
      if (!r || !fs.existsSync(f) || (r.w !== i.w || r.ukuran !== i.ukuran) && !await berubah(r)) {
        const s = await fsp.statfs(app.getPath('userData')); if (i.ukuran > s.bavail * s.bsize - 5e8) throw new Error('Ruang di komputer ini tidak cukup buat membuka file itu.');
        jaga.delete(f); await unduh(p, f, i, hitung('Membuka ' + i.nama, i.ukuran)); const st = await fsp.stat(f); r = { p, w: i.w, ukuran: i.ukuran, file: f, lokalW: st.mtimeMs, lokalU: st.size };
      }
      await catat(r); if (i.edit) awasi(r);
    }
    if (BAHAYA.test(i.nama)) { shell.showItemInFolder(f); kabar({ jenis: 'beres', teks: 'Program tidak dijalankan otomatis. Lokasinya sudah dibuka.' }); return { file: f }; }
    const e = await shell.openPath(f); if (e) { shell.showItemInFolder(f); throw new Error('Belum ada program buat membuka file ini di komputer.'); }
    kabar({ jenis: 'beres', teks: sementara && i.edit ? 'Dibuka. Biarkan Akses NAS menyala, hasil simpan otomatis balik ke NAS.' : '' }); return { file: f, lokal: !sementara };
  }

  async function salin(daftar, otomatis) {
    if (!daftar.length || daftar.length > 200) throw new Error('Pilih 1 sampai 200 item.'); const info = []; for (const p of daftar) { const i = await api('lokal?p=' + qs(p)); info.push({ p, i, f: await lokal(i) }); }
    const perlu = info.filter(x => !x.f); if (otomatis && (perlu.some(x => x.i.dir) || perlu.reduce((n, x) => n + x.i.ukuran, 0) > 5e7)) return { lewat: true };
    if (perlu.length) {
      const d = path.join(TEMP, crypto.createHash('sha256').update(JSON.stringify(perlu.map(x => x.p))).digest('hex').slice(0, 16)), kerja = [];
      const telusur = async (p, t) => { await fsp.mkdir(t, { recursive: true }); for (const x of (await api('isi?p=' + qs(p))).isi) { const q = p + '/' + x.nama, g = path.join(t, namaAman(x.nama)); if (x.dir) await telusur(q, g); else kerja.push([q, g, x]); } };
      for (const x of perlu) { x.f = path.join(d, namaAman(x.i.nama)); if (x.i.dir) await telusur(x.p, x.f); else kerja.push([x.p, x.f, x.i]); }
      const total = kerja.reduce((n, k) => n + k[2].ukuran, 0), st = await fsp.statfs(app.getPath('temp')); let ada = 0; for (const k of kerja) ada += await terpakai(k[1]);
      if (total - ada > st.bavail * st.bsize - 5e8) throw new Error('Ruang di komputer ini tidak cukup.'); await fsp.mkdir(d, { recursive: true }); await fsp.utimes(d, new Date(), new Date());
      // File kecil dikerjakan 6 sekaligus, file besar satu per satu dengan banyak sambungan.
      const maju = hitung('Menyalin ke komputer', total), kecil = kerja.filter(k => k[2].ukuran < 16e6); await Promise.all(Array.from({ length: 6 }, async () => { while (kecil.length) { const [q, g, x] = kecil.shift(); await unduh(q, g, x, maju, 2); } })); for (const [q, g, x] of kerja) if (x.ukuran >= 16e6) await unduh(q, g, x, maju);
    }
    const f = info.map(x => x.f);
    if (WIN) await lari('powershell.exe', ['-NoProfile', '-NonInteractive', '-Sta', '-Command', 'Set-Clipboard -LiteralPath (ConvertFrom-Json $env:AKSES_SALIN)'], { env: { ...process.env, AKSES_SALIN: JSON.stringify(f).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) }, windowsHide: true, timeout: 15000 });
    // Finder butuh URL file asli di pasteboard, satu item per file.
    else { const { stdout } = await lari('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('AppKit'); function run(a) { const p = $.NSPasteboard.generalPasteboard; p.clearContents; return p.writeObjects($(a.map(f => $.NSURL.fileURLWithPath(f)))) ? 'ok' : 'gagal'; }", ...f], { timeout: 15000 }); if (stdout.trim() !== 'ok') throw new Error('Mac menolak menyalin file ini.'); }
    kabar({ jenis: 'beres', teks: '' }); return { nama: f.map(y => path.basename(y)) };
  }
  return { buka, salin, lanjutkan, belum: async () => { for (const r of jaga.values()) if (r.jalan || await berubah(r)) return true; return false; }, DIR };
};
