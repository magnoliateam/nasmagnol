// CI saja: aplikasi 1.2.0 yang terpasang harus berubah jadi 1.2.1 lewat tombol Update, lalu terbuka lagi. node tes/update.js <program> <folder-rilis>
const { _electron } = require('playwright-core'), { spawn, execSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const [, , exe, rilis] = process.argv, WIN = process.platform === 'win32', T = fs.mkdtempSync(path.join(os.tmpdir(), 'up-')), U = 'http://127.0.0.1:4396', tidur = ms => new Promise(o => setTimeout(o, ms));
const asar = WIN ? path.join(path.dirname(exe), 'resources', 'app.asar') : path.resolve(exe, '../../Resources/app.asar'), versi = () => { try { return /"version":\s*"(\d+\.\d+\.\d+)"/.exec(fs.readFileSync(asar, 'latin1'))?.[1]; } catch { return null; } };
fs.mkdirSync(T + '/f'); fs.mkdirSync(T + '/data'); fs.writeFileSync(T + '/folder.json', JSON.stringify({ alamat: U, folder: [{ nama: 'A', jalur: T + '/f' }] })); fs.writeFileSync(T + '/data/pemilik.json', JSON.stringify({ email: 'bos@contoh.id', nama: 'Bos', garam: 'aa', hash: crypto.scryptSync('PasswordTes-123', 'aa', 64, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }).toString('hex') }));
const s = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: 4396, AKSES_DATA: T + '/data', AKSES_FOLDER: T + '/folder.json', AKSES_RILIS: path.resolve(rilis) }, stdio: 'ignore' });
(async () => {
  await tidur(1500); if (versi() !== '1.2.0') throw new Error('awal bukan 1.2.0: ' + versi());
  const a = await _electron.launch({ executablePath: exe, env: { ...process.env, AKSES_ALAMAT: U }, timeout: 60000 }), p = await a.firstWindow(); p.setDefaultTimeout(30000);
  await p.fill('[name=email]', 'bos@contoh.id'); await p.fill('[name=pass]', 'PasswordTes-123'); await p.click('.t.u'); await p.waitForSelector('text=Update tersedia'); await p.click('dialog .aksi .t.u');
  for (let i = 0; versi() !== '1.2.1'; i++) { if (i > 90) throw new Error('masih versi ' + versi()); await tidur(1000); }
  let hidup = false; for (let i = 0; i < 40 && !hidup; i++) { await tidur(1000); try { hidup = execSync(WIN ? 'tasklist /FI "IMAGENAME eq Akses NAS.exe"' : 'pgrep -f "Akses NAS.app/Contents/MacOS" || true').toString().includes(WIN ? 'Akses NAS.exe' : '\n'); } catch { } }
  if (!hidup) throw new Error('tidak terbuka lagi'); console.log(`::notice::Update ${process.platform} 1.2.0 ke 1.2.1 berhasil dan terbuka lagi`); s.kill(); process.exit(0);
})().catch(e => { console.log('::error::' + e.message.split('\n')[0]); s.kill(); process.exit(1); });
