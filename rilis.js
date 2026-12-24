// Tandatangani installer di rilis/ dan tulis rilis/versi.json: node rilis.js 1.2.0 [folder-rilis] [kunci.pem]. Kunci privat disimpan di luar NAS dan repo.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os'), [, , versi, dir = path.join(__dirname, 'rilis'), kunci = path.join(os.homedir(), '.akses-nas', 'kunci-update.pem')] = process.argv;
if (!/^\d+\.\d+\.\d+$/.test(versi || '')) throw new Error('Contoh: node rilis.js 1.2.0');
const F = { windows: 'Akses-NAS-Windows.exe', mac: 'Akses-NAS-Mac-AppleSilicon.zip', 'mac-intel': 'Akses-NAS-Mac-Intel.zip' }, k = crypto.createPrivateKey(fs.readFileSync(kunci)), berkas = {};
for (const [j, f] of Object.entries(F)) { const p = path.join(dir, f); if (!fs.existsSync(p)) continue; const sha256 = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); berkas[j] = { sha256, tanda: crypto.sign(null, Buffer.from(`aksesnas|${versi}|${j}|${sha256}`), k).toString('base64') }; }
fs.writeFileSync(path.join(dir, 'versi.json'), JSON.stringify({ versi, berkas }, null, 2)); console.log(versi, Object.keys(berkas).join(', '));
