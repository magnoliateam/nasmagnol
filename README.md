# Akses NAS

File manager web buat NAS: login email, izin per folder, upload yang bisa lanjut kalau internet putus, preview video, sampah, dan update realtime. Server Node 22 tanpa library, plus aplikasi desktop Windows dan Mac.

- `server.js`, `email.js`, `zip.js`: server. `app/`: tampilan web. `desktop/`: aplikasi Electron. `android/`: aplikasi Android (`node android/bangun.js`).
- `rilis.js`: tandatangani installer dan tulis versi terbaru, dibaca tombol Update di aplikasi. `media.js`: pemutar video dan foto.
- `folder.json`: folder NAS yang ditampilkan dan alamat publik.
- `docker/`: `compose.yaml` + `mulai.sh`, disalin ke `docker/akses-nas` di NAS, lalu dibuat lewat Container Manager.
- `data/` (akun, sesi, App Password) dan `rilis/` (installer) tidak ikut di repo.

Tes: `node tes/server.js`. Build Windows: `npm run win` di `desktop/`. Build Mac: push tag `v*`.
