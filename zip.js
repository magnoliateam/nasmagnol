// ZIP streaming tanpa kompresi, mendukung file > 4 GB (zip64).
const fs = require('fs'), { crc32 } = require('zlib');
const M = 0xffffffff;
const waktu = d => [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
// daftar: iterable async dari { nama, abs, size, mtime, folder }
async function* zip(daftar) {
  let pos = 0; const pusat = [];
  for await (const f of daftar) {
    const nama = Buffer.from(f.nama + (f.folder ? '/' : '')), size = f.folder ? 0 : f.size, besar = size >= M, [j, t] = waktu(f.mtime), awal = pos;
    const x = besar ? Buffer.alloc(20) : Buffer.alloc(0);
    if (besar) { x.writeUInt16LE(1, 0); x.writeUInt16LE(16, 2); x.writeBigUInt64LE(BigInt(size), 4); x.writeBigUInt64LE(BigInt(size), 12); }
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(besar ? 45 : 20, 4); h.writeUInt16LE(size ? 0x808 : 0x800, 6); h.writeUInt16LE(j, 10); h.writeUInt16LE(t, 12);
    h.writeUInt32LE(besar ? M : size, 18); h.writeUInt32LE(besar ? M : size, 22); h.writeUInt16LE(nama.length, 26); h.writeUInt16LE(x.length, 28);
    yield Buffer.concat([h, nama, x]); pos += 30 + nama.length + x.length;
    let crc = 0;
    if (size) {
      let n = 0;
      for await (const c of fs.createReadStream(f.abs, { end: size - 1, highWaterMark: 1 << 18 })) { crc = crc32(c, crc); n += c.length; yield c; }
      if (n !== size) throw new Error('File berubah saat di-zip: ' + f.nama);
      const d = Buffer.alloc(besar ? 24 : 16); d.writeUInt32LE(0x08074b50, 0); d.writeUInt32LE(crc, 4);
      if (besar) { d.writeBigUInt64LE(BigInt(size), 8); d.writeBigUInt64LE(BigInt(size), 16); } else { d.writeUInt32LE(size, 8); d.writeUInt32LE(size, 12); }
      yield d; pos += size + d.length;
    }
    pusat.push({ nama, size, crc, j, t, awal, folder: f.folder });
  }
  const mulai = pos;
  for (const e of pusat) {
    const nilai = [...(e.size >= M ? [e.size, e.size] : []), ...(e.awal >= M ? [e.awal] : [])], x = Buffer.alloc(nilai.length ? 4 + nilai.length * 8 : 0);
    if (nilai.length) { x.writeUInt16LE(1, 0); x.writeUInt16LE(nilai.length * 8, 2); nilai.forEach((v, i) => x.writeBigUInt64LE(BigInt(v), 4 + i * 8)); }
    const h = Buffer.alloc(46), v = nilai.length ? 45 : 20; h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(v, 4); h.writeUInt16LE(v, 6); h.writeUInt16LE(e.size ? 0x808 : 0x800, 8); h.writeUInt16LE(e.j, 12); h.writeUInt16LE(e.t, 14); h.writeUInt32LE(e.crc, 16);
    h.writeUInt32LE(Math.min(e.size, M), 20); h.writeUInt32LE(Math.min(e.size, M), 24); h.writeUInt16LE(e.nama.length, 28); h.writeUInt16LE(x.length, 30); h.writeUInt32LE(e.folder ? 0x10 : 0, 38); h.writeUInt32LE(Math.min(e.awal, M), 42);
    yield Buffer.concat([h, e.nama, x]); pos += 46 + e.nama.length + x.length;
  }
  const n = pusat.length, uk = pos - mulai;
  if (n >= 0xffff || uk >= M || mulai >= M) {
    const z = Buffer.alloc(76); z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14); z.writeBigUInt64LE(BigInt(n), 24); z.writeBigUInt64LE(BigInt(n), 32); z.writeBigUInt64LE(BigInt(uk), 40); z.writeBigUInt64LE(BigInt(mulai), 48);
    z.writeUInt32LE(0x07064b50, 56); z.writeBigUInt64LE(BigInt(pos), 64); z.writeUInt32LE(1, 72); yield z;
  }
  const a = Buffer.alloc(22); a.writeUInt32LE(0x06054b50, 0); a.writeUInt16LE(Math.min(n, 0xffff), 8); a.writeUInt16LE(Math.min(n, 0xffff), 10); a.writeUInt32LE(Math.min(uk, M), 12); a.writeUInt32LE(Math.min(mulai, M), 16); yield a;
}
module.exports = { zip };
