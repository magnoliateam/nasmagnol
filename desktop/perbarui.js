// Update di tempat: ambil versi baru dari NAS, cek tanda tangan, timpa aplikasi yang terpasang, lalu buka lagi.
const { app, session } = require('electron'), fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto'), { spawn, execFile } = require('child_process'), { promisify } = require('util'), { pipeline } = require('stream/promises'), { Readable, Transform } = require('stream');
const KUNCI = 'MCowBQYDK2VwAyEAuN95Jhjd8vnUEnlDvEIN5o5KfSMu9mccychyWq2SS9Y=', lari = promisify(execFile);
const baru = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
module.exports = (ASAL, kabar, tutup) => {
  const jenis = process.platform === 'win32' ? 'windows' : process.arch === 'arm64' ? 'mac' : 'mac-intel'; let jalan = false;
  async function cek() {
    const r = await session.defaultSession.fetch(ASAL + '/api/versi', { cache: 'no-store' }); if (!r.ok) return null; const d = await r.json(), b = d.berkas?.[jenis];
    if (!b || !/^\d+\.\d+\.\d+$/.test(d.versi) || !baru(d.versi, app.getVersion()) || !/^[0-9a-f]{64}$/.test(b.sha256)) return null;
    if (!crypto.verify(null, Buffer.from(`aksesnas|${d.versi}|${jenis}|${b.sha256}`), crypto.createPublicKey({ key: Buffer.from(KUNCI, 'base64'), type: 'spki', format: 'der' }), Buffer.from(b.tanda, 'base64'))) throw new Error('Tanda tangan update tidak sah.');
    return { versi: d.versi, sha256: b.sha256 };
  }
  async function pasang() {
    if (jalan) return; jalan = true;
    try {
      if (!app.isPackaged) throw new Error('Update cuma jalan di aplikasi yang sudah terpasang.'); const v = await cek(); if (!v) return { terbaru: true };
      const bundel = path.resolve(process.execPath, '../../..'); if (jenis !== 'windows') { if (!bundel.endsWith('.app') || /AppTranslocation|^\/Volumes\//.test(bundel)) throw new Error('Geser dulu Akses NAS ke folder Applications, lalu buka dari sana.'); await fsp.access(path.dirname(bundel), fs.constants.W_OK).catch(() => { throw new Error('Akun Mac ini tidak boleh mengubah folder Applications.'); }); }
      const dir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'akses-nas-update-')), f = path.join(dir, jenis === 'windows' ? 'Akses-NAS-Windows.exe' : 'baru.zip');
      const r = await session.defaultSession.fetch(`${ASAL}/software/${jenis}`, { cache: 'no-store' }); if (!r.ok) throw new Error('File update tidak bisa diambil.'); const total = +r.headers.get('content-length') || 0, h = crypto.createHash('sha256'); let n = 0, w = 0;
      await pipeline(Readable.fromWeb(r.body), new Transform({ transform(c, _, ok) { h.update(c); n += c.length; if (Date.now() - w > 200) { w = Date.now(); kabar({ jenis: 'maju', teks: `Memperbarui ke versi ${v.versi}`, sudah: n, total }); } ok(null, c); } }), fs.createWriteStream(f));
      if (h.digest('hex') !== v.sha256) throw new Error('File update rusak di jalan, coba lagi.');
      if (jenis === 'windows') { spawn(f, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref(); tutup(); return {}; }
      const isi = path.join(dir, 'isi'); await lari('/usr/bin/ditto', ['-xk', f, isi]); const segar = path.join(isi, 'Akses NAS.app'); await lari('/usr/bin/codesign', ['--verify', '--deep', '--strict', segar]);
      const siap = bundel + '.baru'; await fsp.rm(siap, { recursive: true, force: true }); await lari('/usr/bin/ditto', [segar, siap]);
      const cadang = bundel + '.lama'; await fsp.rm(cadang, { recursive: true, force: true }); await fsp.rename(bundel, cadang); try { await fsp.rename(siap, bundel); } catch (e) { await fsp.rename(cadang, bundel); throw e; }
      spawn('/bin/sh', ['-c', 'while kill -0 "$1" 2>/dev/null; do sleep 0.3; done; rm -rf "$2" "$3"; open "$4"', 'sh', String(process.pid), cadang, dir, bundel], { detached: true, stdio: 'ignore' }).unref(); tutup(); return {};
    } finally { jalan = false; }
  }
  return { cek, pasang };
};
