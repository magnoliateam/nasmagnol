// CI saja, di Mac asli: buka file di program Mac dan tempel hasil Salin ke Finder. node tes/mac-berkas.js <program>
const { _electron } = require('playwright-core'), { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-')), U = 'http://127.0.0.1:4397', tidur = ms => new Promise(o => setTimeout(o, ms)); let gagal = 0;
const hasil = (ok, t) => { if (!ok) gagal++; console.log(`::${ok ? 'notice' : 'error'}::${ok ? 'OK' : 'GAGAL'} ${t.replace(/\s*\n\s*/g, ' / ').slice(0, 700)}`); };
const osa = (s, ...a) => { try { return execFileSync('/usr/bin/osascript', [...a, '-e', s], { timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch (e) { return 'ERR ' + (e.stderr?.toString() || e.message).trim(); } };
fs.mkdirSync(T + '/f/Map', { recursive: true }); fs.mkdirSync(T + '/data');
fs.writeFileSync(T + '/f/halo & é.txt', 'isi contoh'); fs.writeFileSync(T + '/f/Map/dalam.txt', 'dalam'); fs.writeFileSync(T + '/f/besar.mov', crypto.randomBytes(6e7));
fs.writeFileSync(T + '/f/proyek.prproj', 'contoh'); fs.writeFileSync(T + '/folder.json', JSON.stringify({ alamat: U, folder: [{ nama: 'A', jalur: T + '/f' }] })); fs.writeFileSync(T + '/data/pemilik.json', JSON.stringify({ email: 'bos@contoh.id', nama: 'Bos', garam: 'aa', hash: crypto.scryptSync('PasswordTes-123', 'aa', 64, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }).toString('hex') }));
const s = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: 4397, AKSES_DATA: T + '/data', AKSES_FOLDER: T + '/folder.json' }, stdio: 'ignore' });
const papan = () => osa(`ObjC.import('AppKit'); const p = $.NSPasteboard.generalPasteboard; const u = ObjC.deepUnwrap(p.types); const a = p.readObjectsForClassesOptions($([$.NSURL.class]), $()); const r = []; for (let i = 0; i < a.count; i++) r.push(ObjC.unwrap(a.objectAtIndex(i).path)); JSON.stringify({ tipe: u, file: r })`, '-l', 'JavaScript');
(async () => {
  await tidur(1500);
  const a = await _electron.launch({ executablePath: process.argv[2], env: { ...process.env, AKSES_ALAMAT: U }, timeout: 60000 }), p = await a.firstWindow(); p.setDefaultTimeout(30000);
  await p.fill('[name=email]', 'bos@contoh.id'); await p.fill('[name=pass]', 'PasswordTes-123'); await p.click('.t.u'); await p.waitForSelector('.app');
  await p.evaluate(() => { location.hash = '#p=A'; }); await p.waitForSelector('[data-p="A/besar.mov"]'); await tidur(1000);
  const tutup = async () => { for (let i = 0; i < 3 && await p.$('dialog[open]'); i++) { await p.keyboard.press('Escape'); await tidur(300); } }; await tutup();
  console.log('::notice::versi ' + await a.evaluate(({ app }) => app.getVersion()) + ', kursor ' + await p.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches));

  for (const [p1, nama] of [['A/halo & é.txt', 'halo & é.txt'], ['A/Map', 'Map'], ['A/besar.mov', 'besar.mov']]) {
    execFileSync('/usr/bin/pbcopy', { input: 'kosong' });
    await p.click(`.kartu .buka[data-p="${p1}"]`); const penuh = nama !== 'halo & é.txt' && await p.$('.pilihan button:text-is("Salin ke komputer")'); await (penuh || await p.$('.pilihan button:text-is("Salin")')).click(); await tidur(4000);
    const b = papan(); let j = {}; try { j = JSON.parse(b); } catch { } hasil(j.file?.length === 1 && path.basename(j.file[0]).normalize() === nama.normalize() && fs.existsSync(j.file[0]), `clipboard ${nama}: ${b}`);
    const tuju = fs.mkdtempSync(path.join(os.homedir(), 'tempel-')); await a.evaluate(({ app }) => app.hide()); execFileSync('/usr/bin/open', [tuju]); await tidur(2500); const depan = osa('tell application "System Events" to get name of first process whose frontmost is true'); const r = depan + ' ' + osa('tell application "System Events" to keystroke "v" using command down'); for (let k = 0; k < 10 && !fs.readdirSync(tuju).some(x => x !== '.DS_Store'); k++) await tidur(500); await a.evaluate(({ app, BrowserWindow }) => { app.show(); BrowserWindow.getAllWindows()[0].focus(); });
    const isi = fs.readdirSync(tuju).filter(x => x !== '.DS_Store'); await tidur(1500); hasil(isi.some(x => x.normalize() === nama.normalize()) && (nama !== 'besar.mov' || fs.readFileSync(path.join(tuju, nama)).equals(fs.readFileSync(T + '/f/besar.mov'))), `tempel Finder ${nama}: ${JSON.stringify(isi)} ${r}`);
  }
  await p.dblclick('.kartu .buka[data-p="A/halo & é.txt"]'); await tidur(8000);
  const jalan = n => { try { return execFileSync('/usr/bin/pgrep', ['-fl', n]).toString().trim(); } catch { return ''; } }; hasil(!!jalan('TextEdit.app'), 'klik dua kali teks, TextEdit: ' + jalan('TextEdit.app'));
  hasil(true, 'buka langsung: ' + JSON.stringify(await p.evaluate(() => window.aksesDesktop.buka('A/halo & é.txt'))));
  const layar = () => p.evaluate(() => document.body.innerText.slice(-250));
  await p.dblclick('.kartu .buka[data-p="A/besar.mov"]'); await tidur(12000);
  let qt = ''; try { qt = execFileSync('/usr/bin/pgrep', ['-fl', 'QuickTime Player']).toString().trim(); } catch { } hasil(!!qt, 'klik dua kali video, QuickTime: ' + qt + ' | layar: ' + await layar());
  await p.dblclick('.kartu .buka[data-p="A/proyek.prproj"]'); await tidur(5000); console.log('::notice::prproj tanpa Premiere, layar: ' + (await layar()).replace(/\s+/g, ' '));
  s.kill(); a.process().kill('SIGKILL'); process.exit(gagal ? 1 : 0);
})().catch(e => { hasil(false, e.message.split('\n').slice(0, 3).join(' ')); s.kill(); process.exit(1); });
