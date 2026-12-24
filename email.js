// Pengirim email SMTP kecil tanpa library. Gmail: smtp.gmail.com:465 + App Password.
const tls = require('tls'), net = require('net');
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const lipat = s => s.replace(/.{76}/g, '$&\r\n');

function kirim({ user, pass, ke, judul, teks, html }) {
  const uji = process.env.AKSES_SMTP_UJI; // "host:port" tanpa TLS, cuma buat tes
  return new Promise((ok, no) => {
    const [host, port] = uji ? uji.split(':') : ['smtp.gmail.com', 465];
    const s = uji ? net.connect(+port, host) : tls.connect({ host, port, servername: host });
    const batas = 'b' + Date.now().toString(36);
    const bagian = (jenis, isi) => `--${batas}\r\nContent-Type: ${jenis}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lipat(b64(isi))}\r\n`;
    const pesan = `From: "Akses NAS" <${user}>\r\nTo: <${ke}>\r\nSubject: =?UTF-8?B?${b64(judul)}?=\r\nDate: ${new Date().toUTCString()}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${batas}"\r\n\r\n${bagian('text/plain', teks)}${bagian('text/html', html)}--${batas}--\r\n.`;
    const langkah = [[220, 'EHLO aksesnas'], [250, 'AUTH PLAIN ' + b64(`\0${user}\0${pass}`)], [235, `MAIL FROM:<${user}>`], [250, `RCPT TO:<${ke}>`], [250, 'DATA'], [354, pesan], [250, 'QUIT']];
    let i = 0, sisa = '', beres = false;
    const gagal = e => { if (!beres) { beres = true; s.destroy(); no(e); } };
    s.setTimeout(20000, () => gagal(new Error('Server email tidak menjawab.')));
    s.on('error', gagal); s.on('close', () => gagal(new Error('Koneksi email terputus.')));
    s.on('data', d => {
      sisa += d; let n;
      while (!beres && (n = sisa.indexOf('\n')) >= 0) {
        const b = sisa.slice(0, n).trim(); sisa = sisa.slice(n + 1);
        if (!/^\d{3}( |$)/.test(b)) continue;
        const kode = +b.slice(0, 3);
        if (kode !== langkah[i][0]) return gagal(Object.assign(new Error(kode === 535 || kode === 534 ? 'Gmail menolak App Password-nya.' : `Server email menolak (${kode}).`), { smtp: b }));
        s.write(langkah[i][1] + '\r\n'); i++;
        if (i === langkah.length) { beres = true; s.end(); ok(); }
      }
    });
  });
}
module.exports = { kirim };
