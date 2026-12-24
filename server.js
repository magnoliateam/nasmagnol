// Akses NAS: file manager web dengan login email, izin per folder, reset password lewat email. Butuh Node 22.13+, tanpa library.
const http = require('http'), fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto');
const { promisify } = require('util'), { spawnSync } = require('child_process'), { pipeline } = require('stream/promises'), { Readable } = require('stream');
const { DatabaseSync } = require('node:sqlite');
const { kirim } = require('./email.js'), { zip } = require('./zip.js'), media = require('./media.js');
media.mulai();

const PORT = +process.env.PORT || 4328, APP = path.join(__dirname, 'app'), DATA = process.env.AKSES_DATA || path.join(__dirname, 'data');
const ATUR = JSON.parse(fs.readFileSync(process.env.AKSES_FOLDER || path.join(__dirname, 'folder.json'), 'utf8'));
const POTONG = 8 * 1024 * 1024, UMUR_SESI = 30 * 864e5, UMUR_RESET = 30 * 6e4;
class Tolak extends Error { constructor(kode, pesan) { super(pesan); this.kode = kode; } }

/* ---------- database ---------- */
fs.mkdirSync(path.join(DATA, 'cadangan'), { recursive: true });
const db = new DatabaseSync(path.join(DATA, 'akses.db'));
db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS akun(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, nama TEXT NOT NULL, garam TEXT NOT NULL, hash TEXT NOT NULL, pemilik INTEGER NOT NULL DEFAULT 0, aktif INTEGER NOT NULL DEFAULT 1, izin TEXT NOT NULL DEFAULT '[]', dibuat INTEGER NOT NULL, terakhir INTEGER);
CREATE TABLE IF NOT EXISTS sesi(hash TEXT PRIMARY KEY, akun INTEGER NOT NULL REFERENCES akun(id) ON DELETE CASCADE, dipakai INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reset(hash TEXT PRIMARY KEY, akun INTEGER NOT NULL REFERENCES akun(id) ON DELETE CASCADE, habis INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, w INTEGER NOT NULL, siapa TEXT NOT NULL, aksi TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sampah(id TEXT PRIMARY KEY, folder TEXT NOT NULL, asal TEXT NOT NULL, jenis TEXT NOT NULL, akun INTEGER, siapa TEXT NOT NULL, w INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS unggah(id TEXT PRIMARY KEY, akun INTEGER NOT NULL, folder TEXT NOT NULL, tujuan TEXT NOT NULL, nama TEXT NOT NULL, ukuran INTEGER NOT NULL, w INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
const satu = (s, ...a) => db.prepare(s).get(...a), semua = (s, ...a) => db.prepare(s).all(...a), jalan = (s, ...a) => db.prepare(s).run(...a);
const meta = k => satu('SELECT v FROM meta WHERE k=?', k)?.v, setMeta = (k, v) => jalan('INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v);
const catat = (siapa, aksi, detail = '') => { jalan('INSERT INTO log(w,siapa,aksi,detail) VALUES(?,?,?,?)', Date.now(), siapa, aksi, detail); jalan('DELETE FROM log WHERE id < (SELECT MAX(id) FROM log)-5000'); };

// Akun pemilik pertama diimpor dari data/pemilik.json (isinya hash, bukan password).
const AWAL = path.join(DATA, 'pemilik.json');
if (!satu('SELECT 1 FROM akun') && fs.existsSync(AWAL)) {
  const a = JSON.parse(fs.readFileSync(AWAL, 'utf8'));
  jalan('INSERT INTO akun(email,nama,garam,hash,pemilik,dibuat) VALUES(?,?,?,?,1,?)', a.email.toLowerCase(), a.nama, a.garam, a.hash, Date.now());
  fs.unlinkSync(AWAL);
}
function harian() {
  try {
    const d = path.join(DATA, 'cadangan'), f = path.join(d, new Date().toISOString().slice(0, 10) + '.db');
    if (!fs.existsSync(f)) { db.prepare('VACUUM INTO ?').run(f); fs.readdirSync(d).filter(x => /^\d{4}-\d\d-\d\d\.db$/.test(x)).sort().slice(0, -30).forEach(x => fs.unlinkSync(path.join(d, x))); }
    jalan('DELETE FROM sesi WHERE dipakai<?', Date.now() - UMUR_SESI); jalan('DELETE FROM reset WHERE habis<?', Date.now());
    for (const u of semua('SELECT * FROM unggah WHERE w<?', Date.now() - 2 * 864e5)) { fs.rmSync(tempat(u), { force: true }); jalan('DELETE FROM unggah WHERE id=?', u.id); }
  } catch (e) { console.error('Perawatan harian gagal:', e.message); }
}

/* ---------- akun & sesi ---------- */
const scrypt = promisify(crypto.scrypt), sidik = t => crypto.createHash('sha256').update(t).digest('hex'), acak = () => crypto.randomBytes(32).toString('base64url');
const olah = async (p, g) => (await scrypt(p.normalize('NFKC'), g, 64, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 })).toString('hex');
const sama = (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const cekPass = p => { if (typeof p !== 'string' || p.length < 10 || p.length > 200) throw new Tolak(400, 'Password minimal 10 karakter.'); return p; };
const cekEmail = e => { e = String(e || '').trim().toLowerCase(); if (e.length > 200 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e)) throw new Tolak(400, 'Format email salah.'); return e; };
const cekNama = n => { n = String(n || '').trim(); if (!n || n.length > 60) throw new Tolak(400, 'Nama wajib diisi, maksimal 60 karakter.'); return n; };
async function gantiPass(id, p) { const g = crypto.randomBytes(16).toString('hex'), h = await olah(p, g); jalan('UPDATE akun SET garam=?,hash=? WHERE id=?', g, h, id); jalan('DELETE FROM sesi WHERE akun=?', id); jalan('DELETE FROM reset WHERE akun=?', id); }

const ip = r => (r.headers['x-forwarded-for'] || '').split(',').pop().trim() || r.socket.remoteAddress;
const hitung = new Map();
function batasi(kunci, maks, menit) { const k = Date.now(), a = (hitung.get(kunci) || []).filter(t => k - t < menit * 6e4); if (a.length >= maks) throw new Tolak(429, `Terlalu banyak percobaan. Coba lagi ${menit} menit lagi.`); a.push(k); hitung.set(kunci, a); }
setInterval(() => { for (const [k, a] of hitung) if (Date.now() - a.at(-1) > 36e5) hitung.delete(k); }, 6e5).unref();

const kue = r => /(?:^|;\s*)nas=([\w-]{40,})/.exec(r.headers.cookie || '')?.[1];
function siapa(r) {
  const t = kue(r); if (!t) return null; const h = sidik(t);
  const a = satu('SELECT a.*, s.dipakai FROM sesi s JOIN akun a ON a.id=s.akun WHERE s.hash=? AND a.aktif=1', h), k = Date.now();
  if (!a || k - a.dipakai > UMUR_SESI) return null;
  if (k - a.dipakai > 36e5) jalan('UPDATE sesi SET dipakai=? WHERE hash=?', k, h);
  a.izin = JSON.parse(a.izin); a.sesi = h; return a;
}
const pasangKue = (r, s, t) => s.setHeader('Set-Cookie', `nas=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${t ? UMUR_SESI / 1000 : 0}${r.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
function masukkan(r, s, id) { const t = acak(); jalan('INSERT INTO sesi VALUES(?,?,?)', sidik(t), id, Date.now()); jalan('UPDATE akun SET terakhir=? WHERE id=?', Date.now(), id); pasangKue(r, s, t); }
const profil = a => ({ id: a.id, email: a.email, nama: a.nama, pemilik: !!a.pemilik });

/* ---------- jalur & izin ---------- */
const AKAR = new Map(ATUR.folder.map(f => [f.nama, { ...f, tutup: new Set((f.tutup || []).map(x => x.toLowerCase())) }]));
const terlarang = (akar, n) => n.startsWith('.') || /^(@eadir|#recycle|#snapshot|thumbs\.db|desktop\.ini)$/i.test(n) || akar.tutup.has(n.toLowerCase());
const diDalam = (p, induk) => p === induk || p.startsWith(induk + '/');
function hak(a, p) { // 'edit' | 'lihat' | null
  if (a.pemilik) return 'edit';
  return a.izin.filter(z => diDalam(p, z.p)).sort((x, y) => y.p.length - x.p.length)[0]?.mode || null;
}
function jalur(a, p, mode = 'lihat') {
  if (typeof p !== 'string' || p.length > 4000 || /[\\\0]/.test(p)) throw new Tolak(400, 'Alamat folder salah.');
  const b = p.split('/'), akar = AKAR.get(b[0]);
  if (!akar || b.some(x => !x || x === '..') || b.slice(1).some(x => terlarang(akar, x))) throw new Tolak(404, 'File atau folder tidak ada.');
  const h = hak(a, p); if (!h) throw new Tolak(404, 'File atau folder tidak ada.');
  if (mode === 'edit' && h !== 'edit') throw new Tolak(403, 'Akun ini cuma boleh melihat folder itu.');
  const abs = path.join(akar.jalur, ...b.slice(1));
  let asli, dasar; try { asli = fs.realpathSync(abs); dasar = fs.realpathSync(akar.jalur); } catch { throw new Tolak(404, 'File atau folder tidak ada.'); }
  const rel = path.relative(dasar, asli);
  if (rel && (rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).some(x => terlarang(akar, x)))) throw new Tolak(404, 'File atau folder tidak ada.');
  return { akar, abs, p, nama: b.at(-1), induk: b.slice(0, -1).join('/'), puncak: b.length === 1 };
}
function cekBerkas(akar, n) { n = String(n || '').normalize('NFC').trim(); if (!n || n === '..' || Buffer.byteLength(n) > 240 || /[\\/:*?"<>|\x00-\x1f]/.test(n) || /[. ]$/.test(n)) throw new Tolak(400, 'Nama tidak boleh kosong atau berisi \\ / : * ? " < > |'); if (terlarang(akar, n)) throw new Tolak(400, 'Nama itu tidak boleh dipakai.'); return n; }
function unik(dir, n) { if (!fs.existsSync(path.join(dir, n))) return n; const e = path.extname(n), d = n.slice(0, n.length - e.length); for (let i = 2; ; i++) { const c = `${d} (${i})${e}`; if (!fs.existsSync(path.join(dir, c))) return c; } }
// Container jalan sebagai root; samakan pemilik file baru dengan folder induknya supaya tetap bisa diedit lewat SMB.
const ikutInduk = async f => { try { const s = await fsp.stat(path.dirname(f)); await fsp.chown(f, s.uid, s.gid); } catch { } };
const siapkan = d => { if (!fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); } return d; };
const tempat = u => path.join(AKAR.get(u.folder)?.jalur || DATA, '.akses-unggah', u.id);
const pindahSampah = (akar, id) => path.join(akar.jalur, '.akses-sampah', id);
const foldersaya = a => a.pemilik ? [...AKAR.keys()].map(p => ({ p, mode: 'edit' })) : a.izin.filter(z => AKAR.has(z.p.split('/')[0]));

async function isiFolder(a, x) {
  const e = (await fsp.readdir(x.abs, { withFileTypes: true })).filter(d => !terlarang(x.akar, d.name) && (d.isFile() || d.isDirectory()));
  let n = 0;
  return (await Promise.all(e.map(async d => {
    try {
      const f = path.join(x.abs, d.name), s = await fsp.stat(f), dir = d.isDirectory();
      return { nama: d.name, dir, ukuran: dir ? null : s.size, w: s.mtimeMs, isi: dir && n++ < 400 ? (await fsp.readdir(f).catch(() => [])).filter(y => !terlarang(x.akar, y)).length : null };
    } catch { return null; }
  }))).filter(Boolean);
}
async function* telusur(akar, abs, awalan) {
  const e = await fsp.readdir(abs, { withFileTypes: true }).catch(() => []);
  for (const d of e) {
    if (terlarang(akar, d.name) || !(d.isFile() || d.isDirectory())) continue;
    const f = path.join(abs, d.name), nama = awalan ? awalan + '/' + d.name : d.name, s = await fsp.stat(f).catch(() => null); if (!s) continue;
    yield { nama, abs: f, folder: d.isDirectory(), size: s.size, mtime: s.mtime };
    if (d.isDirectory()) yield* telusur(akar, f, nama);
  }
}

/* ---------- salin (jalan di latar belakang, satu per satu) ---------- */
const tugas = new Map(); let antrean = Promise.resolve();
for (const k of AKAR.values()) try { const d = path.join(k.jalur, '.akses-unggah'); for (const n of fs.readdirSync(d)) if (n.startsWith('salin-')) fs.rmSync(path.join(d, n), { recursive: true, force: true }); } catch { }
function buang(x, a) { const id = crypto.randomUUID(), jenis = fs.statSync(x.abs).isDirectory() ? 'folder' : 'file', dir = siapkan(pindahSampah(x.akar, id)); fs.renameSync(x.abs, path.join(dir, x.nama)); jalan('INSERT INTO sampah VALUES(?,?,?,?,?,?,?)', id, x.akar.nama, x.p, jenis, a.id, a.email, Date.now()); }
function mulaiSalin(a, d, t, potong) {
  if ([...tugas.values()].filter(j => j.akun === a.id && (j.st === 'tunggu' || j.st === 'jalan')).length >= 10) throw new Tolak(429, 'Tunggu salinan sebelumnya selesai dulu.');
  const j = { id: crypto.randomUUID(), akun: a.id, st: 'tunggu', potong, nama: d.length === 1 ? d[0].nama : d.length + ' item', ke: t.p, total: 0, sudah: 0, kini: null }; tugas.set(j.id, j);
  antrean = antrean.then(() => kerjakan(j, a, d.map(x => x.p), t.p, potong)).catch(e => { j.st = j.batal ? 'batal' : 'gagal'; j.err = e instanceof Tolak ? e.message : e.code === 'ENOSPC' ? 'Ruang NAS penuh.' : 'Gagal menyalin.'; if (!j.batal && !(e instanceof Tolak)) console.error('Salin:', e); }).finally(() => { j.kini = null; setTimeout(() => tugas.delete(j.id), 6e5).unref(); });
  return { tugas: j.id };
}
async function kerjakan(j, a, sumber, ke, potong) {
  const stop = () => { if (j.batal) throw new Tolak(499, 'Dibatalkan.'); }; stop(); j.st = 'jalan';
  const t = jalur(a, ke, 'edit'), d = sumber.map(p => jalur(a, p, potong ? 'edit' : 'lihat')), rencana = [];
  for (const x of d) { const st = await fsp.stat(x.abs), isi = []; if (st.isDirectory()) for await (const f of telusur(x.akar, x.abs, '')) { stop(); isi.push(f); if (!f.folder) j.total += f.size; } else j.total += st.size; rencana.push({ x, st, isi }); }
  const ruang = await fsp.statfs(t.abs); if (j.total > ruang.bavail * ruang.bsize - 1e9) throw new Tolak(507, 'Ruang NAS tidak cukup.');
  const kerja = path.join(siapkan(path.join(t.akar.jalur, '.akses-unggah')), 'salin-' + j.id); await fsp.mkdir(kerja);
  const satuFile = async (dari, tuju, size, mtime) => { stop(); j.kini = tuju; await fsp.copyFile(dari, tuju, fs.constants.COPYFILE_FICLONE); if ((await fsp.stat(tuju)).size !== size) throw new Tolak(409, 'File berubah saat disalin, coba lagi.'); await fsp.utimes(tuju, mtime, mtime).catch(() => { }); j.kini = null; j.sudah += size; };
  try {
    const pemilikInduk = await fsp.stat(t.abs), punya = f => fsp.chown(f, pemilikInduk.uid, pemilikInduk.gid).catch(() => { });
    for (const { x, st, isi } of rencana) {
      const tuju = path.join(kerja, x.nama);
      if (st.isDirectory()) { await fsp.mkdir(tuju); await punya(tuju); for (const f of isi) { const g = path.join(tuju, f.nama); if (f.folder) await fsp.mkdir(g); else await satuFile(f.abs, g, f.size, f.mtime); await punya(g); } } else { await satuFile(x.abs, tuju, st.size, st.mtime); await punya(tuju); }
      stop(); fs.renameSync(tuju, path.join(t.abs, unik(t.abs, x.nama))); catat(a.email, potong ? 'pindah' : 'salin', `${x.p} → ${t.p}`);
      if (potong) buang(x, a); // antar folder utama: aslinya masuk Sampah, jadi masih bisa dipulihkan
    }
    j.st = 'beres';
  } finally { await fsp.rm(kerja, { recursive: true, force: true }); }
}

/* ---------- email ---------- */
const smtp = () => { const v = meta('smtp'); return v ? JSON.parse(v) : null; };
const aman = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function kirimLink(a, undangan) {
  const t = acak(), menit = undangan ? 1440 : UMUR_RESET / 6e4; jalan('INSERT INTO reset VALUES(?,?,?)', sidik(t), a.id, Date.now() + menit * 6e4);
  const url = `${ATUR.alamat}/#reset=${t}`, judul = undangan ? 'Undangan Akses NAS' : 'Reset password Akses NAS', lama = undangan ? '24 jam' : '30 menit';
  const kata = undangan ? 'Kamu diundang ke Akses NAS. Klik tombol ini buat bikin password.' : 'Ada permintaan reset password buat akun ini. Kalau bukan kamu, abaikan aja email ini.';
  await kirim({ ...smtp(), ke: a.email, judul, teks: `Halo ${a.nama},\n\n${kata}\n\n${url}\n\nLink berlaku ${lama} dan cuma bisa dipakai sekali.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:440px;margin:auto;padding:28px;color:#1c1b22"><h2>${judul}</h2><p>Halo ${aman(a.nama)},</p><p>${kata}</p><p style="margin:26px 0"><a href="${url}" style="background:#6d3df0;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none">${undangan ? 'Bikin password' : 'Ganti password'}</a></p><p style="color:#777;font-size:13px">Link berlaku ${lama} dan cuma bisa dipakai sekali.</p></div>` });
}

/* ---------- API ---------- */
const pemilik = a => { if (!a.pemilik) throw new Tolak(403, 'Cuma pemilik yang boleh.'); };
const cekIzin = z => { if (!Array.isArray(z) || z.length > 100) throw new Tolak(400, 'Izin folder salah.'); return JSON.stringify(z.map(x => { jalur({ pemilik: 1 }, x?.p); if (!['lihat', 'edit'].includes(x.mode)) throw new Tolak(400, 'Izin folder salah.'); return { p: x.p, mode: x.mode }; })); };
const anggota = id => { const a = satu('SELECT * FROM akun WHERE id=?', Number(id) || 0); if (!a) throw new Tolak(404, 'Akun tidak ada.'); return a; };
const kunciUnggah = new Set();
const PALSU = { garam: '00', hash: '00'.repeat(64) };

const TERBUKA = {
  async 'POST /api/masuk'(r, s, b) {
    const email = String(b.email || '').trim().toLowerCase(), pass = String(b.pass || '').slice(0, 200);
    batasi('m:' + ip(r), 10, 15); batasi('e:' + email.slice(0, 200), 40, 15);
    const a = satu('SELECT * FROM akun WHERE email=?', email), cocok = sama(await olah(pass, (a || PALSU).garam), (a || PALSU).hash);
    if (!a || !cocok || !a.aktif) { catat(email.slice(0, 80) || '-', 'gagal masuk', ip(r)); throw new Tolak(401, 'Email atau password salah.'); }
    hitung.delete('m:' + ip(r)); hitung.delete('e:' + email); masukkan(r, s, a.id); catat(a.email, 'masuk', ip(r)); return { akun: profil(a) };
  },
  async 'POST /api/lupa'(r, s, b) {
    const email = cekEmail(b.email); batasi('l:' + ip(r), 5, 15);
    if (!smtp()) throw new Tolak(503, 'Email pengirim belum dipasang. Hubungi pemilik NAS.');
    const a = satu('SELECT * FROM akun WHERE email=? AND aktif=1', email);
    if (a) { let boleh = true; try { batasi('r:' + email, 3, 30); } catch { boleh = false; } if (boleh) kirimLink(a).then(() => catat(a.email, 'minta reset password'), e => { console.error('Email gagal:', e.smtp || e.message); catat(a.email, 'email reset gagal', e.message); }); }
    return { pesan: 'Kalau email itu terdaftar, link reset sudah dikirim. Cek juga folder spam.' };
  },
  async 'POST /api/reset'(r, s, b) {
    batasi('t:' + ip(r), 10, 15); cekPass(b.pass); const h = sidik(String(b.token || ''));
    const x = satu('SELECT * FROM reset WHERE hash=? AND habis>?', h, Date.now()); if (!x) throw new Tolak(400, 'Link sudah kedaluwarsa atau sudah dipakai. Minta link baru.');
    jalan('DELETE FROM reset WHERE hash=?', h); const a = anggota(x.akun); if (!a.aktif) throw new Tolak(403, 'Akun ini dimatikan.');
    await gantiPass(a.id, b.pass); masukkan(r, s, a.id); catat(a.email, 'ganti password lewat email'); return { akun: profil(a) };
  }
};
const API = {
  async 'GET /api/saya'(r, s, b, a) {
    let simpan = null; try { const f = await fsp.statfs([...AKAR.values()][0].jalur); simpan = { total: f.blocks * f.bsize, sisa: f.bavail * f.bsize }; } catch { }
    return { akun: profil(a), folder: foldersaya(a), simpan, email: a.pemilik ? smtp()?.user || null : undefined, alamat: ATUR.alamat };
  },
  async 'POST /api/keluar'(r, s, b, a) { jalan('DELETE FROM sesi WHERE hash=?', a.sesi); pasangKue(r, s, ''); return {}; },
  async 'POST /api/password'(r, s, b, a) { batasi('p:' + a.id, 8, 15); if (!sama(await olah(String(b.lama || '').slice(0, 200), a.garam), a.hash)) throw new Tolak(400, 'Password lama salah.'); await gantiPass(a.id, cekPass(b.baru)); masukkan(r, s, a.id); catat(a.email, 'ganti password'); return {}; },
  async 'GET /api/isi'(r, s, b, a, q) {
    const x = jalur(a, q.get('p')); if (!fs.statSync(x.abs).isDirectory()) throw new Tolak(400, 'Itu bukan folder.');
    return { p: x.p, mode: hak(a, x.p), isi: await isiFolder(a, x) };
  },
  // Buat aplikasi desktop: di mana file ini di share jaringan (dipakai kalau drive NAS sudah terpasang di komputer itu).
  async 'GET /api/lokal'(r, s, b, a, q) { const x = jalur(a, q.get('p')), st = await fsp.stat(x.abs), k = x.akar; return { nama: x.nama, dir: st.isDirectory(), ukuran: st.size, w: st.mtimeMs, edit: hak(a, x.p) === 'edit', share: k.share || null, jalur: k.share ? [...(k.sub ? k.sub.split('/') : []), ...x.p.split('/').slice(1)] : null }; },
  async 'GET /api/media'(r, s, b, a, q) { const x = jalur(a, q.get('p')); if (!media.siap()) throw new Tolak(503, 'Pemutar di NAS masih disiapkan, coba sebentar lagi.'); try { return await media.info(x.abs); } catch { throw new Tolak(415, 'Isi file ini tidak dikenali.'); } },
  async 'GET /api/cari'(r, s, b, a, q) {
    const kata = (q.get('q') || '').trim().toLowerCase(); if (kata.length < 2) throw new Tolak(400, 'Ketik minimal 2 huruf.');
    batasi('c:' + a.id, 60, 1); const mulai = Date.now(), hasil = []; let penuh = true;
    luar: for (const z of q.get('p') ? [{ p: q.get('p') }] : foldersaya(a)) {
      let x; try { x = jalur(a, z.p); } catch { continue; }
      for await (const f of telusur(x.akar, x.abs, '')) {
        if (path.posix.basename(f.nama).toLowerCase().includes(kata)) hasil.push({ nama: path.posix.basename(f.nama), p: x.p + '/' + f.nama, dir: f.folder, ukuran: f.folder ? null : f.size, w: f.mtime.getTime(), isi: null });
        if (hasil.length >= 200 || Date.now() - mulai > 12000 || r.socket.destroyed) { penuh = false; break luar; }
      }
    }
    return { isi: hasil, penuh };
  },
  async 'POST /api/folder'(r, s, b, a) { const x = jalur(a, b.p, 'edit'), n = cekBerkas(x.akar, b.nama), f = path.join(x.abs, n); if (fs.existsSync(f)) throw new Tolak(409, 'Nama itu sudah ada.'); await fsp.mkdir(f); await ikutInduk(f); catat(a.email, 'bikin folder', x.p + '/' + n); return { nama: n }; },
  async 'POST /api/nama'(r, s, b, a) {
    const x = jalur(a, b.p, 'edit'); if (x.puncak) throw new Tolak(400, 'Folder utama tidak bisa diganti namanya.'); jalur(a, x.induk, 'edit');
    const n = cekBerkas(x.akar, b.nama), t = path.join(path.dirname(x.abs), n); if (n !== x.nama && fs.existsSync(t) && n.toLowerCase() !== x.nama.toLowerCase()) throw new Tolak(409, 'Nama itu sudah ada.');
    await fsp.rename(x.abs, t); catat(a.email, 'ganti nama', `${x.p} → ${n}`); return {};
  },
  async 'POST /api/pindah'(r, s, b, a) {
    const t = jalur(a, b.ke, 'edit'); if (!fs.statSync(t.abs).isDirectory()) throw new Tolak(400, 'Tujuannya bukan folder.');
    const d = daftar(b.p).map(p => jalur(a, p, 'edit'));
    for (const x of d) { if (x.puncak) throw new Tolak(400, 'Folder utama tidak bisa dipindah.'); if (diDalam(t.p, x.p)) throw new Tolak(400, 'Folder tidak bisa dipindah ke dalam dirinya sendiri.'); jalur(a, x.induk, 'edit'); }
    if (d.some(x => x.akar !== t.akar)) return mulaiSalin(a, d, t, true);
    for (const x of d) if (x.induk !== t.p) { fs.renameSync(x.abs, path.join(t.abs, unik(t.abs, x.nama))); catat(a.email, 'pindah', `${x.p} → ${t.p}`); }
    return {};
  },
  async 'POST /api/salin'(r, s, b, a) {
    const t = jalur(a, b.ke, 'edit'); if (!fs.statSync(t.abs).isDirectory()) throw new Tolak(400, 'Tujuannya bukan folder.');
    const d = daftar(b.p).map(p => jalur(a, p)); for (const x of d) { if (x.puncak) throw new Tolak(400, 'Folder utama tidak bisa disalin sekaligus.'); if (diDalam(t.p, x.p)) throw new Tolak(400, 'Folder tidak bisa disalin ke dalam dirinya sendiri.'); }
    return mulaiSalin(a, d, t, false);
  },
  async 'GET /api/tugas'(r, s, b, a) { return { isi: [...tugas.values()].filter(j => j.akun === a.id).map(j => { let n = j.sudah; if (j.kini) try { n += fs.statSync(j.kini).size; } catch { } return { id: j.id, st: j.st, potong: j.potong, nama: j.nama, ke: j.ke, total: j.total, sudah: Math.min(n, j.total), err: j.err }; }) }; },
  async 'POST /api/tugas/batal'(r, s, b, a) { const j = tugas.get(String(b.id)); if (!j || j.akun !== a.id) throw new Tolak(404, 'Tidak ada.'); j.batal = true; return {}; },
  async 'POST /api/hapus'(r, s, b, a) {
    const d = daftar(b.p).map(p => { const x = jalur(a, p, 'edit'); if (x.puncak) throw new Tolak(400, 'Folder utama tidak bisa dihapus.'); jalur(a, x.induk, 'edit'); return x; });
    for (const x of d) { buang(x, a); catat(a.email, 'hapus', x.p); }
    return {};
  },
  async 'GET /api/sampah'(r, s, b, a) { return { isi: (a.pemilik ? semua('SELECT * FROM sampah ORDER BY w DESC LIMIT 1000') : semua('SELECT * FROM sampah WHERE akun=? ORDER BY w DESC LIMIT 1000', a.id)).map(x => ({ id: x.id, asal: x.asal, dir: x.jenis === 'folder', siapa: x.siapa, w: x.w })) }; },
  async 'POST /api/pulihkan'(r, s, b, a) {
    const x = satu('SELECT * FROM sampah WHERE id=?', String(b.id)); if (!x || (!a.pemilik && x.akun !== a.id)) throw new Tolak(404, 'Tidak ada di sampah.');
    const i = x.asal.lastIndexOf('/'), n = x.asal.slice(i + 1); let t; try { t = jalur(a, x.asal.slice(0, i), 'edit'); } catch (e) { throw e.kode === 404 ? new Tolak(409, 'Folder asalnya sudah tidak ada.') : e; }
    const dir = pindahSampah(t.akar, x.id), baru = unik(t.abs, n); fs.renameSync(path.join(dir, n), path.join(t.abs, baru)); fs.rmSync(dir, { recursive: true, force: true }); jalan('DELETE FROM sampah WHERE id=?', x.id); catat(a.email, 'pulihkan', x.asal); return {};
  },
  async 'POST /api/musnahkan'(r, s, b, a) { pemilik(a); for (const id of daftar(b.id)) { const x = satu('SELECT * FROM sampah WHERE id=?', id); if (!x || !AKAR.has(x.folder)) continue; await fsp.rm(pindahSampah(AKAR.get(x.folder), x.id), { recursive: true, force: true }); jalan('DELETE FROM sampah WHERE id=?', x.id); catat(a.email, 'hapus permanen', x.asal); } return {}; },

  async 'POST /api/unggah/mulai'(r, s, b, a) {
    let x = jalur(a, b.p, 'edit'); if (!fs.statSync(x.abs).isDirectory()) throw new Tolak(400, 'Tujuannya bukan folder.');
    const sub = b.sub ? String(b.sub).split('/') : []; if (sub.length > 40) throw new Tolak(400, 'Foldernya terlalu dalam.');
    for (const n of sub) { const m = cekBerkas(x.akar, n), f = path.join(x.abs, m); if (!fs.existsSync(f)) { fs.mkdirSync(f); await ikutInduk(f); } x = jalur(a, x.p + '/' + m, 'edit'); }
    const nama = cekBerkas(x.akar, b.nama); if (!Number.isSafeInteger(b.ukuran) || b.ukuran < 0) throw new Tolak(400, 'Ukuran file salah.');
    const f = await fsp.statfs(x.abs); if (b.ukuran > f.bavail * f.bsize - 1e9) throw new Tolak(507, 'Ruang NAS tidak cukup.');
    const id = crypto.randomUUID(), u = { id, folder: x.akar.nama }; siapkan(path.dirname(tempat(u))); fs.writeFileSync(tempat(u), '');
    jalan('INSERT INTO unggah VALUES(?,?,?,?,?,?,?)', id, a.id, x.akar.nama, x.p, nama, b.ukuran, Date.now()); return { id, potong: POTONG };
  },
  async 'POST /api/unggah/selesai'(r, s, b, a) {
    const u = unggahan(a, b.id), x = jalur(a, u.tujuan, 'edit'), f = tempat(u); if (kunciUnggah.has(u.id) || fs.statSync(f).size !== u.ukuran) throw new Tolak(409, 'File belum lengkap.');
    // timpa: simpan balik dari aplikasi desktop. Versi lama masuk Sampah; kalau file di NAS sudah diubah orang lain, disimpan sebagai salinan.
    let bentrok = false;
    if (b.timpa) { let l = null; try { l = jalur(a, x.p + '/' + u.nama, 'edit'); } catch (e) { if (e.kode !== 404) throw e; } if (l) { const st = fs.statSync(l.abs); if (st.isFile() && st.size === b.timpa.ukuran && Math.abs(st.mtimeMs - b.timpa.w) < 2) buang(l, a); else bentrok = true; } }
    const n = unik(x.abs, u.nama), jadi = path.join(x.abs, n); fs.renameSync(f, jadi); await ikutInduk(jadi); jalan('DELETE FROM unggah WHERE id=?', u.id); catat(a.email, b.timpa ? 'simpan' : 'upload', x.p + '/' + n); const st = fs.statSync(jadi); return { nama: n, p: x.p + '/' + n, ukuran: st.size, w: st.mtimeMs, bentrok };
  },
  async 'POST /api/unggah/batal'(r, s, b, a) { const u = unggahan(a, b.id); fs.rmSync(tempat(u), { force: true }); jalan('DELETE FROM unggah WHERE id=?', u.id); return {}; },

  async 'GET /api/log'(r, s, b, a) { pemilik(a); return { isi: semua('SELECT w,siapa,aksi,detail FROM log ORDER BY id DESC LIMIT 300') }; },
  async 'GET /api/tim'(r, s, b, a) { pemilik(a); return { isi: semua('SELECT * FROM akun ORDER BY pemilik DESC, nama').map(x => ({ ...profil(x), aktif: !!x.aktif, izin: JSON.parse(x.izin), terakhir: x.terakhir })) }; },
  async 'POST /api/tim'(r, s, b, a) {
    pemilik(a); const email = cekEmail(b.email), nama = cekNama(b.nama), izin = cekIzin(b.izin); if (satu('SELECT 1 FROM akun WHERE email=?', email)) throw new Tolak(409, 'Email itu sudah terdaftar.');
    if (!b.undang) cekPass(b.pass); else if (!smtp()) throw new Tolak(400, 'Pasang email pengirim dulu di Pengaturan, atau isi password-nya langsung.');
    const g = crypto.randomBytes(16).toString('hex'), h = await olah(b.undang ? acak() : b.pass, g), id = Number(jalan('INSERT INTO akun(email,nama,garam,hash,izin,dibuat) VALUES(?,?,?,?,?,?)', email, nama, g, h, izin, Date.now()).lastInsertRowid);
    catat(a.email, 'tambah anggota', email); if (b.undang) try { await kirimLink(anggota(id), true); } catch (e) { jalan('DELETE FROM akun WHERE id=?', id); throw new Tolak(502, 'Undangan gagal dikirim: ' + e.message); } return { id };
  },
  async 'POST /api/tim/ubah'(r, s, b, a) {
    pemilik(a); const x = anggota(b.id); if (x.pemilik) throw new Tolak(400, 'Akun pemilik tidak diubah dari sini.'); const nama = cekNama(b.nama), izin = cekIzin(b.izin); if (b.pass) cekPass(b.pass);
    jalan('UPDATE akun SET nama=?,izin=?,aktif=? WHERE id=?', nama, izin, b.aktif ? 1 : 0, x.id); if (b.pass) await gantiPass(x.id, b.pass); if (!b.aktif) { jalan('DELETE FROM sesi WHERE akun=?', x.id); jalan('DELETE FROM reset WHERE akun=?', x.id); } catat(a.email, 'ubah anggota', x.email); return {};
  },
  async 'POST /api/tim/hapus'(r, s, b, a) { pemilik(a); const x = anggota(b.id); if (x.pemilik) throw new Tolak(400, 'Akun pemilik tidak bisa dihapus.'); jalan('DELETE FROM akun WHERE id=?', x.id); catat(a.email, 'hapus anggota', x.email); return {}; },
  async 'POST /api/email'(r, s, b, a) {
    pemilik(a); batasi('k:' + a.id, 6, 10); const c = { user: cekEmail(b.user), pass: String(b.pass || '').replace(/\s/g, '') }; if (!/^[\x21-\x7e]{8,100}$/.test(c.pass)) throw new Tolak(400, 'App Password salah format.');
    try { await kirim({ ...c, ke: a.email, judul: 'Tes email Akses NAS', teks: 'Berhasil. Reset password lewat email sudah aktif.', html: '<p>Berhasil. Reset password lewat email sudah aktif.</p>' }); } catch (e) { throw new Tolak(502, e.message); }
    setMeta('smtp', JSON.stringify(c)); catat(a.email, 'pasang email pengirim', c.user); return {};
  }
};
const daftar = p => { if (!Array.isArray(p) || !p.length || p.length > 500 || p.some(x => typeof x !== 'string')) throw new Tolak(400, 'Pilih file dulu.'); return p; };
const unggahan = (a, id) => { const u = satu('SELECT * FROM unggah WHERE id=? AND akun=?', String(id), a.id); if (!u) throw new Tolak(404, 'Upload tidak ditemukan.'); return u; };

async function terimaPotongan(r, a, q) {
  const u = unggahan(a, q.get('id')); jalur(a, u.tujuan, 'edit'); const f = tempat(u), ada = fs.statSync(f).size, dari = Number(q.get('dari'));
  if (kunciUnggah.has(u.id)) throw new Tolak(423, 'Potongan sebelumnya masih diproses.');
  if (dari !== ada) { r.resume(); return { ada }; } // klien melanjutkan dari posisi ini
  const panjang = Number(r.headers['content-length']); if (!(panjang <= POTONG && ada + panjang <= u.ukuran)) throw new Tolak(413, 'Potongan terlalu besar.');
  kunciUnggah.add(u.id); let n = 0;
  try {
    await pipeline(r, async function* (src) { for await (const c of src) { n += c.length; if (n > POTONG || ada + n > u.ukuran) throw new Tolak(413, 'Potongan terlalu besar.'); yield c; } }, fs.createWriteStream(f, { flags: 'a' }));
    jalan('UPDATE unggah SET w=? WHERE id=?', Date.now(), u.id); return { ada: ada + n };
  } catch (e) { fs.truncateSync(f, ada); throw e; } finally { kunciUnggah.delete(u.id); }
}

/* ---------- kirim file ---------- */
const JENIS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.pdf': 'application/pdf',
  ...Object.fromEntries('.txt .md .csv .json .srt .log .js .css .html .xml .svg .py .yaml .yml .ini'.split(' ').map(e => [e, 'text/plain; charset=utf-8'])) };
const lampiran = n => `filename="${n.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`;
async function kirimFile(r, s, a, q, unduh) {
  const x = jalur(a, q.get('p')), st = await fsp.stat(x.abs), ext = path.extname(x.nama).toLowerCase(), jenis = JENIS[ext];
  if (st.isDirectory()) throw new Tolak(400, 'Itu folder.');
  const k = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-cache', ETag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`,
    'Content-Type': !unduh && jenis || 'application/octet-stream', 'Content-Disposition': `${unduh || !jenis ? 'attachment' : 'inline'}; ${lampiran(x.nama)}`, 'Content-Security-Policy': ext === '.pdf' ? "default-src 'none'; frame-ancestors 'self'; style-src 'unsafe-inline'; object-src 'self'" : "default-src 'none'; sandbox; frame-ancestors 'self'" };
  if (r.headers['if-none-match'] === k.ETag && !r.headers.range) { s.writeHead(304, k); return s.end(); }
  let dari = 0, ke = st.size - 1, kode = 200; const m = /^bytes=(\d*)-(\d*)$/.exec(r.headers.range || '');
  if (m && (m[1] || m[2]) && (!r.headers['if-range'] || r.headers['if-range'] === k.ETag)) {
    if (m[1]) { dari = +m[1]; if (m[2]) ke = Math.min(+m[2], ke); } else dari = Math.max(0, st.size - +m[2]);
    if (dari > ke) { s.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return s.end(); }
    kode = 206; k['Content-Range'] = `bytes ${dari}-${ke}/${st.size}`;
  }
  s.writeHead(kode, { ...k, 'Content-Length': ke - dari + 1 }); if (r.method === 'HEAD' || !st.size) return s.end();
  if (unduh && !dari) catat(a.email, 'download', x.p);
  await pipeline(fs.createReadStream(x.abs, { start: dari, end: ke, highWaterMark: 1 << 18 }), s).catch(() => { });
}
async function kirimZip(r, s, a, q) {
  const d = daftar(q.getAll('p')).map(p => jalur(a, p)), nama = (d.length === 1 ? d[0].nama : 'Akses NAS') + '.zip';
  async function* isi() { for (const x of d) { const st = await fsp.stat(x.abs); yield { nama: x.nama, abs: x.abs, folder: st.isDirectory(), size: st.size, mtime: st.mtime }; if (st.isDirectory()) yield* telusur(x.akar, x.abs, x.nama); } }
  catat(a.email, 'download zip', d.map(x => x.p).join(', ').slice(0, 500));
  s.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; ${lampiran(nama)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  await pipeline(Readable.from(zip(isi()), { objectMode: false }), s).catch(e => { if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('ZIP:', e.message); });
}

/* ---------- realtime: kabari browser kalau isi folder berubah ---------- */
const pantauan = new Map();
function pantau(r, s, a, q) {
  const x = jalur(a, q.get('p')), n = pantauan.get(a.id) || 0; if (n >= 20) throw new Tolak(429, 'Terlalu banyak tab terbuka.');
  pantauan.set(a.id, n + 1); s.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); s.write('retry: 3000\n\n');
  let jeda, w; const kabar = () => { clearTimeout(jeda); jeda = setTimeout(() => s.write('event: ubah\ndata: 1\n\n'), 400); };
  try { w = fs.watch(x.abs, kabar); w.on('error', () => s.end()); } catch { s.write('event: ubah\ndata: 1\n\n'); }
  const detak = setInterval(() => { const k = siapa(r); if (!k || !hak(k, x.p)) return s.end(); s.write(': ok\n\n'); }, 25000);
  s.on('close', () => { clearTimeout(jeda); clearInterval(detak); w?.close(); const m = pantauan.get(a.id) - 1; m > 0 ? pantauan.set(a.id, m) : pantauan.delete(a.id); });
}

/* ---------- server ---------- */
const STATIS = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/gaya.css': ['gaya.css', 'text/css; charset=utf-8'], '/figtree.woff2': ['figtree.woff2', 'font/woff2'], '/logo.svg': ['logo.svg', 'image/svg+xml'] };
// Aplikasi desktop: file di rilis/ boleh di-download tanpa login (isinya cuma jendela ke web ini).
const RILIS = process.env.AKSES_RILIS || path.join(__dirname, 'rilis'), SOFT = { windows: ['Akses-NAS-Windows.exe'], android: ['Akses-NAS-Android.apk'], mac: ['Akses-NAS-Mac-AppleSilicon.zip'], 'mac-intel': ['Akses-NAS-Mac-Intel.zip'] };
const berkasSoft = k => Object.hasOwn(SOFT, k) ? SOFT[k].find(f => fs.existsSync(path.join(RILIS, f))) : undefined;
const software = () => Object.fromEntries(Object.keys(SOFT).flatMap(k => { const f = berkasSoft(k); return f ? [[k, fs.statSync(path.join(RILIS, f)).size]] : []; }));
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const badan = async r => { if (Number(r.headers['content-length']) > 1e6) throw new Tolak(413, 'Datanya terlalu besar.'); const p = []; let n = 0; for await (const c of r) { if ((n += c.length) > 1e6) throw new Tolak(413, 'Datanya terlalu besar.'); p.push(c); } try { const b = JSON.parse(Buffer.concat(p).toString('utf8') || '{}'); if (!b || typeof b !== 'object') throw 0; return b; } catch { throw new Tolak(400, 'JSON rusak.'); } };
const server = http.createServer(async (r, s) => {
  const json = (k, isi) => { if (s.headersSent || r.destroyed && !r.complete) return s.destroy(); if (!r.complete) { if (!(Number(r.headers['content-length']) < 64e6)) s.setHeader('Connection', 'close'); r.resume(); } s.writeHead(k, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); s.end(JSON.stringify(isi)); };
  try {
    const u = new URL(r.url, 'http://x'), p = u.pathname, q = u.searchParams, k = `${r.method} ${p}`;
    if (STATIS[p] && (r.method === 'GET' || r.method === 'HEAD')) { const [f, t] = STATIS[p]; s.writeHead(200, { 'Content-Type': t, 'Cache-Control': f.endsWith('woff2') ? 'max-age=2592000' : 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' }); return s.end(r.method === 'HEAD' ? undefined : fs.readFileSync(path.join(APP, f))); }
    if (k === 'GET /api/versi') { let v = {}; try { v = JSON.parse(fs.readFileSync(path.join(RILIS, 'versi.json'), 'utf8')); } catch { } try { v.android = JSON.parse(fs.readFileSync(path.join(RILIS, 'android.json'), 'utf8')); } catch { } return json(200, v); }
    if (k === 'GET /api/software') return json(200, software());
    if (p.startsWith('/software/') && r.method === 'GET') { const sw = berkasSoft(p.slice(10)); if (!sw) throw new Tolak(404, 'Aplikasinya belum tersedia.'); const f = path.join(RILIS, sw); s.writeHead(200, { 'Content-Type': sw.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/octet-stream', 'Content-Length': fs.statSync(f).size, 'Content-Disposition': `attachment; filename="${sw}"`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); return await pipeline(fs.createReadStream(f), s).catch(() => { }); }
    if (r.method !== 'GET' && r.method !== 'HEAD' && r.headers['x-akses'] !== '1') throw new Tolak(403, 'Permintaan ditolak.'); // penahan CSRF
    if (Object.hasOwn(TERBUKA, k)) return json(200, await TERBUKA[k](r, s, await badan(r)));
    const a = siapa(r); if (!a) throw new Tolak(401, 'Masuk dulu.');
    if (Object.hasOwn(API, k)) return json(200, await API[k](r, s, r.method === 'POST' ? await badan(r) : null, a, q));
    if (k === 'PUT /api/unggah') return json(200, await terimaPotongan(r, a, q));
    if (k === 'GET /api/pantau') return pantau(r, s, a, q);
    if (p === '/buka' || p === '/unduh') return await kirimFile(r, s, a, q, p === '/unduh');
    if (k === 'GET /putar') { const x = jalur(a, q.get('p')), t = Math.max(0, Math.min(1e6, Number(q.get('t')) || 0)); if (!media.siap() || !fs.statSync(x.abs).isFile()) throw new Tolak(503, 'Pemutar belum siap.'); s.setHeader('Content-Type', 'video/mp4'); s.setHeader('Cache-Control', 'no-store'); s.setHeader('X-Content-Type-Options', 'nosniff'); if (!media.putar(x.abs, t, s, q.get('audio') !== '1')) { s.removeHeader('Content-Type'); throw new Tolak(429, 'Pemutar lagi penuh, coba sebentar lagi.'); } return; }
    if (k === 'GET /gambar') { const x = jalur(a, q.get('p')), st = fs.statSync(x.abs); if (!media.siap() || !st.isFile()) throw new Tolak(503, 'Pratinjau belum siap.'); let g; try { g = await media.gambar(x.abs, st.size); } catch (e) { throw e.sibuk ? new Tolak(429, 'NAS lagi sibuk, coba lagi.') : new Tolak(415, 'Gambar ini tidak bisa ditampilkan.'); } s.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': g.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }); return s.end(g); }
    if (k === 'GET /zip') return await kirimZip(r, s, a, q);
    throw new Tolak(404, 'Tidak ada.');
  } catch (e) { if (!(e instanceof Tolak) && e.code !== 'ERR_STREAM_PREMATURE_CLOSE' && e.code !== 'ECONNRESET') console.error(e); json(e instanceof Tolak ? e.kode : 500, { error: e instanceof Tolak ? e.message : 'Server lagi bermasalah.' }); }
});
server.requestTimeout = 15 * 6e4;
harian(); setInterval(harian, 36e5).unref();
server.listen(PORT, () => console.log(`Akses NAS jalan di port ${PORT}`));
for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => { db.close(); process.exit(0); });

// Di container: kode berubah = keluar, Docker menyalakan ulang dengan versi baru.
const KODE = ['server.js', 'email.js', 'zip.js', 'media.js', 'folder.json'].map(f => path.join(__dirname, f));
if (fs.existsSync('/.dockerenv')) for (const f of KODE) fs.watchFile(f, { interval: 5000 }, () => setTimeout(() => { if (KODE.filter(x => x.endsWith('.js')).every(x => spawnSync(process.execPath, ['--check', x]).status === 0)) process.kill(process.pid, 'SIGTERM'); }, 4000));
