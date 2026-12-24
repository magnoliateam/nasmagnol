// Pratinjau media lewat ffmpeg: video apa pun jadi H.264 720p yang ringan, foto HEIC/RAW/PSD/TIFF jadi JPEG.
const fs = require('fs'), path = require('path'), { spawn, execFile } = require('child_process'), { promisify } = require('util');
const lari = promisify(execFile), OPSI = { maxBuffer: 1 << 26, timeout: 40000, windowsHide: true };
let siap = false, memasang = null;
// Di container Alpine ffmpeg dipasang sendiri saat pertama jalan, jadi compose tidak perlu diubah.
async function pasang() {
  try { await lari('ffmpeg', ['-version'], OPSI); await lari('ffprobe', ['-version'], OPSI); siap = true; return; } catch { }
  if (!fs.existsSync('/sbin/apk')) return;
  try { await lari('/sbin/apk', ['add', '--no-cache', 'ffmpeg'], { ...OPSI, timeout: 6e5 }); siap = true; console.log('ffmpeg terpasang'); } catch (e) { console.error('ffmpeg gagal dipasang:', e.message.slice(0, 200)); memasang = null; setTimeout(mulai, 10 * 6e4).unref(); }
}
const mulai = () => memasang ||= pasang();
// Daftar format dikunci supaya file yang menyamar (playlist) tidak bisa menyuruh ffmpeg membaca file lain.
const BENTUK = ['-protocol_whitelist', 'file,pipe,fd', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mxf,mpegts,mpeg,flv,asf,wav,mp3,aac,flac,ogg,aiff'];
async function info(abs) {
  const { stdout } = await lari('ffprobe', ['-v', 'error', ...BENTUK, '-show_entries', 'format=duration,bit_rate:stream=codec_type,codec_name,pix_fmt,width,height:stream_disposition=attached_pic', '-of', 'json', 'file:' + abs], OPSI);
  const d = JSON.parse(stdout), v = (d.streams || []).find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = (d.streams || []).find(s => s.codec_type === 'audio');
  return { durasi: +d.format?.duration || 0, bitrate: +d.format?.bit_rate || 0, video: v?.codec_name || null, piksel: v?.pix_fmt, lebar: v?.width, tinggi: v?.height, audio: a?.codec_name || null };
}
let aktif = 0;
function putar(abs, dari, s, video) {
  if (aktif >= 3) return false; aktif++;
  const kode = video ? ['-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale=-2:'trunc(min(720,ih)/2)*2':flags=fast_bilinear,format=yuv420p", '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '27', '-maxrate', '1800k', '-bufsize', '3600k', '-g', '60', '-r', '30'] : ['-map', '0:a:0', '-vn'];
  const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', ...BENTUK, ...(video ? ['-skip_loop_filter', 'all', '-flags2', '+fast'] : []), '-ss', String(dari), '-i', 'file:' + abs, ...kode, '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-sn', '-dn', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  try { require('os').setPriority(p.pid, 10); } catch { }
  p.on('error', () => s.destroy()); p.on('close', () => { aktif--; s.end(); }); s.on('close', () => p.kill('SIGKILL')); p.stdout.pipe(s); return true;
}
// Foto RAW kamera menyimpan JPEG utuh di dalamnya: ambil yang paling besar.
async function jpegDalamRaw(abs) {
  const b = await fs.promises.readFile(abs); let hasil = null;
  for (let i = b.indexOf('ffd8ff', 0, 'hex'); i >= 0; i = b.indexOf('ffd8ff', i + 3, 'hex')) { // ikuti segmen JPEG sampai akhir
    let k = i + 2, w = 0;
    while (k + 4 < b.length && b[k] === 0xff && b[k + 1] !== 0xda) { const m = b[k + 1]; if (m >= 0xc0 && m <= 0xc2) w = b.readUInt16BE(k + 7); if (m === 0xc3) { w = 0; break; } k += 2 + b.readUInt16BE(k + 2); }
    if (!w || b[k] !== 0xff || b[k + 1] !== 0xda) continue;
    let z = k + 2; for (; ;) { z = b.indexOf(0xff, z); if (z < 0 || z + 1 >= b.length) { z = -1; break; } if (b[z + 1] === 0xd9) { z += 2; break; } z += 2; }
    if (z > 0 && (!hasil || w > hasil.w)) hasil = { w, isi: b.subarray(i, z) };
  }
  return hasil?.isi || null;
}
const RAW = /^\.(rw2|dng|cr2|cr3|arw|nef|orf|raf)$/;
const PIPA = { '.tif': 'tiff_pipe', '.tiff': 'tiff_pipe', '.psd': 'psd_pipe', '.bmp': 'bmp_pipe', '.exr': 'exr_pipe' };
let gambarAktif = 0;
async function gambar(abs, ukuran) {
  const ext = path.extname(abs).toLowerCase(), heif = /^\.(heic|heif|hif)$/.test(ext); if (ukuran > 4e8) throw new Error('terlalu besar'); if (gambarAktif >= 3) throw Object.assign(new Error('sibuk'), { sibuk: true });
  gambarAktif++;
  try {
    // HEIC disusun dari petak-petak; ffmpeg menggabungkannya sendiri asal tidak diberi filter lain, jadi pengecilan dilakukan di langkah kedua.
    const isi = heif ? (await promisify(execFile)('ffmpeg', ['-v', 'error', '-nostdin', ...BENTUK, '-i', 'file:' + abs, '-frames:v', '1', '-q:v', '3', '-f', 'mjpeg', 'pipe:1'], { ...OPSI, encoding: 'buffer' })).stdout : RAW.test(ext) ? await jpegDalamRaw(abs) : await fs.promises.readFile(abs); if (!isi?.length) throw new Error('tidak ada pratinjau');
    return await new Promise((ok, no) => {
      const p = spawn('ffmpeg', ['-v', 'error', ...['-protocol_whitelist', 'pipe,fd', '-f', PIPA[ext] || 'jpeg_pipe', '-frame_size', String(isi.length), '-i', 'pipe:0'], '-frames:v', '1', '-vf', "scale='min(2000,iw)':-2", '-q:v', '4', '-f', 'mjpeg', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }), h = [];
      const t = setTimeout(() => p.kill('SIGKILL'), 40000); p.on('error', no); p.stdin.on('error', () => { }); p.stdin.end(isi || undefined); p.stdout.on('data', c => h.push(c)); p.on('close', () => { clearTimeout(t); h.length ? ok(Buffer.concat(h)) : no(new Error('gagal dibaca')); });
    });
  } finally { gambarAktif--; }
}
module.exports = { mulai, siap: () => siap, info, putar, gambar };
