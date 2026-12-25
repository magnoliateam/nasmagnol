// Tes download banyak sambungan: isi utuh, tahan putus, lanjut dari posisi terakhir, dan file berubah ditolak.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), assert = require('assert'), unduh = require('../desktop/unduh.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')); let isi = crypto.randomBytes(5_300_001), etag = '"a"', putus = 0, terkirim = 0, bareng = 0, maks = 0, batas = Infinity, n = 0;
const s = http.createServer((r, o) => { const [, a, b] = /bytes=(\d+)-(\d+)/.exec(r.headers.range); if (r.headers['if-range'] && r.headers['if-range'] !== etag) { o.writeHead(200); return o.end(isi); } if (terkirim >= batas) { o.writeHead(503); return o.end(); } maks = Math.max(maks, ++bareng); o.on('close', () => bareng--); const d = isi.subarray(+a, +b + 1); o.writeHead(206, { etag, 'Content-Length': d.length }); if (++n % 3 === 0 && putus-- > 0) { o.write(d.subarray(0, 1000)); terkirim += 1000; return setTimeout(() => o.destroy(), 20); } terkirim += d.length; setTimeout(() => o.end(d), 15); });
s.listen(0, async () => {
  const ambil = (h, signal) => fetch(`http://127.0.0.1:${s.address().port}/`, { headers: h, signal }), o = { potong: 1 << 18, jalur: 6, sabar: 400 }, w = Date.now() - 1e7, info = () => ({ ukuran: isi.length, w }), sama = f => assert(fs.readFileSync(f).equals(isi));
  try {
    let maju = 0; const m = x => maju += x, f = path.join(T, 'sub', 'a é.mov');
    putus = 5; await unduh(ambil, f, info(), m, { ...o, sabar: 5000 }); sama(f); assert.equal(maju, isi.length); assert(maks > 1 && maks <= 6); assert.deepEqual(fs.readdirSync(path.dirname(f)), ['a é.mov']); console.log('  ok utuh walau 5 kali putus,', maks, 'sambungan');
    terkirim = 0; maju = 0; await unduh(ambil, f, info(), m, o); assert.equal(terkirim, 0); assert.equal(maju, isi.length); console.log('  ok file yang sudah ada tidak diulang');
    const g = path.join(T, 'b.mov'); batas = 2e6; await assert.rejects(unduh(ambil, g, info(), () => { }, o), /posisi terakhir/); assert(!fs.existsSync(g)); const dulu = terkirim; batas = Infinity; await unduh(ambil, g, info(), () => { }, o); sama(g); assert(terkirim < isi.length + 2e5, String(terkirim)); console.log('  ok lanjut dari', dulu, 'byte');
    const h = path.join(T, 'c.mov'); terkirim = 0; batas = 1e6; await assert.rejects(unduh(ambil, h, info(), () => { }, o)); batas = Infinity; isi = crypto.randomBytes(isi.length); etag = '"b"'; await assert.rejects(unduh(ambil, h, info(), () => { }, o), /berubah/); await unduh(ambil, h, info(), () => { }, o); sama(h); console.log('  ok file yang berubah tidak tercampur');
    isi = Buffer.alloc(0); const z = path.join(T, 'nol'); await unduh(ambil, z, info(), () => { }, o); assert.equal(fs.statSync(z).size, 0); console.log('  ok file kosong');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { s.closeAllConnections(); s.close(); fs.rmSync(T, { recursive: true, force: true }); }
});
