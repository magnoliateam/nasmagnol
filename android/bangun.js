// Bikin rilis/Akses-NAS-Android.apk tanpa Gradle. Butuh JDK 17+ dan Android SDK (platform 36, build-tools 34+).
// Naikkan VERSI dan NAMA_VERSI tiap rilis. --uji http://alamat = varian debug buat emulator, jangan dibagikan.
const VERSI = 1, NAMA_VERSI = '1.0.0';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const UJI = process.argv[2] === '--uji' ? process.argv[3] : null, WIN = process.platform === 'win32', AKAR = path.join(__dirname, '..');
const SDK = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk'), BT = path.join(SDK, 'build-tools', fs.readdirSync(path.join(SDK, 'build-tools')).filter(v => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop()), JAR = path.join(SDK, 'platforms', 'android-36', 'android.jar');
const K = fs.mkdtempSync(path.join(os.tmpdir(), 'akses-apk-')), j = (...p) => path.join(K, ...p), jalan = (alat, ...a) => execFileSync(alat, a, { stdio: ['ignore', 'inherit', 'inherit'] }), java = a => process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', a) : a, alat = n => path.join(BT, n + (WIN ? '.exe' : ''));
// Kunci tanda tangan dibuat sekali, disimpan di luar NAS dan repo. Kalau hilang, update tidak bisa dipasang di atas versi lama.
const R = UJI ? K : path.join(os.homedir(), '.akses-nas'), KUNCI = path.join(R, 'android.jks'), SANDI = path.join(R, 'android.jks.txt');
try {
  if (!fs.existsSync(KUNCI)) { fs.mkdirSync(R, { recursive: true }); fs.writeFileSync(SANDI, crypto.randomBytes(24).toString('hex')); jalan(java('keytool'), '-genkeypair', '-keystore', KUNCI, '-storepass:file', SANDI, '-alias', 'aksesnas', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '18250', '-dname', 'CN=Akses NAS'); }
  fs.cpSync(path.join(__dirname, 'res'), j('res'), { recursive: true, filter: f => !/Thumbs\.db$/.test(f) }); let manifes = fs.readFileSync(path.join(__dirname, 'AndroidManifest.xml'), 'utf8');
  if (UJI) { fs.writeFileSync(j('res/values/alamat.xml'), `<resources><string name="alamat">${UJI}</string></resources>`); manifes = manifes.replace('usesCleartextTraffic="false"', 'usesCleartextTraffic="true"'); } fs.writeFileSync(j('AndroidManifest.xml'), manifes);
  fs.mkdirSync(j('kelas')); fs.mkdirSync(j('dex')); const PKG = ['id', 'magnoliateam', 'aksesnas'], S = path.join(__dirname, 'src');
  jalan(alat('aapt2'), 'compile', '--dir', j('res'), '-o', j('res.zip'));
  jalan(alat('aapt2'), 'link', '-o', j('a.apk'), '-I', JAR, '--manifest', j('AndroidManifest.xml'), '--java', j('gen'), '--min-sdk-version', '29', '--target-sdk-version', '36', '--version-code', String(VERSI), '--version-name', NAMA_VERSI, ...(UJI ? ['--debug-mode'] : []), j('res.zip'));
  jalan(java('javac'), '-Xlint:-options', '--release', '8', '-encoding', 'UTF-8', '-classpath', JAR, '-d', j('kelas'), j('gen', ...PKG, 'R.java'), ...fs.readdirSync(S).filter(f => f.endsWith('.java')).map(f => path.join(S, f)));
  jalan(java('java'), '-cp', path.join(BT, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--release', '--lib', JAR, '--min-api', '29', '--output', j('dex'), ...fs.readdirSync(j('kelas', ...PKG)).map(f => j('kelas', ...PKG, f)));
  jalan(java('jar'), 'uMf', j('a.apk'), '-C', j('dex'), 'classes.dex'); jalan(alat('zipalign'), '-f', '4', j('a.apk'), j('b.apk'));
  jalan(java('java'), '-jar', path.join(BT, 'lib', 'apksigner.jar'), 'sign', '--ks', KUNCI, '--ks-pass', 'file:' + SANDI, '--out', j('c.apk'), j('b.apk')); jalan(java('java'), '-jar', path.join(BT, 'lib', 'apksigner.jar'), 'verify', '--print-certs', j('c.apk'));
  const H = path.join(AKAR, 'rilis'), hasil = path.join(H, UJI ? 'uji.apk' : 'Akses-NAS-Android.apk'); fs.mkdirSync(H, { recursive: true }); fs.copyFileSync(j('c.apk'), hasil);
  if (!UJI) fs.writeFileSync(path.join(H, 'android.json'), JSON.stringify({ versi: NAMA_VERSI, kode: VERSI, sha256: crypto.createHash('sha256').update(fs.readFileSync(hasil)).digest('hex') }));
  console.log(`Jadi: ${hasil} v${NAMA_VERSI} (${Math.round(fs.statSync(hasil).size / 1024)} KB)`);
} finally { fs.rmSync(K, { recursive: true, force: true }); }
