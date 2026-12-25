// CI saja, di Windows: Salin ke komputer (kecil, folder, 60 MB) harus masuk clipboard dengan isi utuh. node tes/win-berkas.js <folder desktop>
const { _electron } = require('playwright-core'), { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), U = 'http://127.0.0.1:4398', dir = path.resolve(process.argv[2]); let gagal = 0; const hasil = (ok, t) => { if (!ok) gagal++; console.log(`::${ok ? 'notice' : 'error'}::${ok ? 'OK' : 'GAGAL'} ${String(t).replace(/\s*\n\s*/g, ' / ').slice(0, 600)}`); };
fs.mkdirSync(T + '/f/Map/dalam', { recursive: true }); fs.mkdirSync(T + '/data'); fs.writeFileSync(T + '/f/halo & é.txt', 'isi contoh'); for (let i = 0; i < 9; i++) fs.writeFileSync(T + `/f/Map/dalam/${i}.txt`, 'isi' + i); fs.writeFileSync(T + '/f/besar.mov', crypto.randomBytes(6e7));
fs.writeFileSync(T + '/folder.json', JSON.stringify({ alamat: U, folder: [{ nama: 'A', jalur: T + '/f' }] })); fs.writeFileSync(T + '/data/pemilik.json', JSON.stringify({ email: 'bos@contoh.id', nama: 'Bos', garam: 'aa', hash: crypto.scryptSync('PasswordTes-123', 'aa', 64, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }).toString('hex') }));
const s = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: 4398, AKSES_DATA: T + '/data', AKSES_FOLDER: T + '/folder.json' }, stdio: 'ignore' });
const sama = (a, b) => fs.statSync(a).isDirectory() ? fs.readdirSync(a).length === fs.readdirSync(b).length && fs.readdirSync(a).every(n => sama(path.join(a, n), path.join(b, n))) : fs.readFileSync(a).equals(fs.readFileSync(b));
(async () => {
  await new Promise(o => setTimeout(o, 1500)); const a = await _electron.launch({ executablePath: require(dir + '/node_modules/electron'), args: [dir], env: { ...process.env, AKSES_ALAMAT: U }, timeout: 60000 }), p = await a.firstWindow(); p.setDefaultTimeout(30000);
  await p.fill('[name=email]', 'bos@contoh.id'); await p.fill('[name=pass]', 'PasswordTes-123'); await p.click('.t.u'); await p.waitForSelector('.app');
  for (const n of ['halo & é.txt', 'Map', 'besar.mov']) {
    const t = Date.now(), r = await p.evaluate(x => window.aksesDesktop.salin([x], false), 'A/' + n), dt = Date.now() - t, k = execFileSync('powershell.exe', ['-NoProfile', '-Sta', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Clipboard -Format FileDropList).FullName']).toString('utf8').trim();
    hasil(!r.salah && path.basename(k) === n && sama(T + '/f/' + n, k), `salin ${n}: ${JSON.stringify(r)} ${dt} ms`);
  }
  s.kill(); a.process().kill('SIGKILL'); process.exit(gagal ? 1 : 0);
})().catch(e => { hasil(false, e.message); s.kill(); process.exit(1); });
