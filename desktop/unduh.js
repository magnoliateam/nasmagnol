// Download file besar lewat beberapa sambungan sekaligus, dan lanjut dari posisi terakhir kalau putus atau aplikasi ditutup.
const fs = require('fs'), fsp = fs.promises, path = require('path');
const POTONG = 8 << 20, JALUR = 12, tidur = ms => new Promise(o => setTimeout(o, ms));
// ambil(headers, signal) -> Response dari file yang sama. info = { ukuran, w } dari NAS. maju(n) dipanggil per potongan data.
module.exports = async function unduh(ambil, tuju, info, maju, { potong = POTONG, jalur = JALUR, sabar = 5 * 6e4, diam = 30000 } = {}) {
  const total = info.ukuran, st = await fsp.stat(tuju).catch(() => null), t = tuju + '.sebagian', rekam = tuju + '.lanjut';
  if (st && st.size === total && Math.abs(st.mtimeMs - info.w) < 2500) return maju(total);
  await fsp.mkdir(path.dirname(tuju), { recursive: true });
  const jumlah = Math.ceil(total / potong); let c = await fsp.readFile(rekam, 'utf8').then(JSON.parse).catch(() => null);
  if (!c || c.total !== total || c.w !== info.w || c.potong !== potong || !Array.isArray(c.sudah) || !fs.existsSync(t)) c = { total, w: info.w, potong, etag: null, sudah: [] };
  const sudah = new Set(c.sudah), f = await fsp.open(t, sudah.size ? 'r+' : 'w'), antre = []; let henti = null, tulis = Promise.resolve();
  for (let i = 0; i < jumlah; i++) { const n = Math.min(potong, total - i * potong); if (sudah.has(i)) maju(n); else antre.push(i); }
  const simpan = () => tulis = tulis.then(() => fsp.writeFile(rekam, JSON.stringify({ ...c, sudah: [...sudah] })));
  async function satu(i) {
    const awal = i * potong, akhir = Math.min(total, awal + potong); let pos = awal, gagalSejak = 0, coba = 0;
    while (pos < akhir) {
      if (henti) throw henti; const ac = new AbortController(); let jam = setTimeout(() => ac.abort(), diam);
      try {
        const r = await ambil({ Range: `bytes=${pos}-${akhir - 1}`, ...(c.etag ? { 'If-Range': c.etag } : {}) }, ac.signal);
        if (r.status !== 206) { await r.body?.cancel().catch(() => { }); throw Object.assign(new Error(r.status === 200 || r.status === 416 ? 'File di NAS baru saja berubah, coba lagi.' : r.status === 401 ? 'Login sudah habis, masuk lagi.' : r.status === 403 || r.status === 404 ? 'File tidak ada atau aksesnya sudah dicabut.' : 'NAS tidak menjawab.'), { berubah: r.status === 200 || r.status === 416, tetap: r.status < 500 && r.status !== 429 }); }
        c.etag ??= r.headers.get('etag');
        for await (const b of r.body) { clearTimeout(jam); if (henti) throw henti; if (pos + b.length > akhir) throw new Error('Data kelebihan.'); await f.write(b, 0, b.length, pos); pos += b.length; maju(b.length); gagalSejak = coba = 0; jam = setTimeout(() => ac.abort(), diam); }
        if (pos < akhir) throw new Error('Koneksi putus.');
      } catch (e) {
        ac.abort(); if (henti || e.tetap || e.code === 'ENOSPC') throw e; gagalSejak ||= Date.now();
        if (Date.now() - gagalSejak > sabar) throw new Error('Koneksi putus terlalu lama. Ulangi, nanti lanjut dari posisi terakhir.'); await tidur(Math.min(15000, 500 * 2 ** coba++));
      } finally { clearTimeout(jam); }
    }
    sudah.add(i); await simpan();
  }
  try {
    if (antre.length) await satu(antre.shift()); // potongan pertama menentukan versi file (ETag)
    const hasil = await Promise.allSettled(Array.from({ length: Math.min(jalur, antre.length) }, async () => { while (antre.length) try { await satu(antre.shift()); } catch (e) { henti ||= e; throw e; } })); if (hasil.some(x => x.status === 'rejected')) throw henti;
    await tulis; await f.close();
  } catch (e) { await tulis.catch(() => { }); await f.close().catch(() => { }); if (e.berubah) { await fsp.rm(t, { force: true }); await fsp.rm(rekam, { force: true }); } throw e; }
  await fsp.utimes(t, new Date(), new Date(info.w)); await fsp.rename(t, tuju); await fsp.rm(rekam, { force: true });
};
