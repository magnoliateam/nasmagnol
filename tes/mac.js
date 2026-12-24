// Dijalankan di Mac (GitHub Actions): buka aplikasi jadi, pastikan halaman login dari NAS muncul.
const { _electron } = require('playwright-core');
(async () => {
  const a = await _electron.launch({ executablePath: process.argv[2], timeout: 60000 });
  const p = await a.firstWindow(); await p.waitForSelector('text=Lupa password?', { timeout: 60000 });
  console.log('::notice::Halaman login muncul di ' + process.arch + ', alamat ' + new URL(p.url()).host); await a.close();
})().catch(e => { console.log('::error::' + e.message.split('\n')[0]); process.exit(1); });
