package id.magnoliateam.aksesnas;

import android.net.Uri;
import android.webkit.CookieManager;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.JSONException;
import org.json.JSONObject;

/** Bicara dengan server NAS memakai sesi login yang sama dengan halaman web. */
class Nas {
    static final String CATATAN = "catatan.json";

    interface Maju { void naik(long sudah, long total); }

    final String asal;
    final File cache;

    Nas(String asal, File cache) { this.asal = asal; this.cache = cache; }

    private HttpURLConnection sambung(String jalur, String metode) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(asal + jalur).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestMethod(metode);
        c.setRequestProperty("X-Akses", "1");
        String k = CookieManager.getInstance().getCookie(asal);
        if (k != null) c.setRequestProperty("Cookie", k);
        return c;
    }

    private static byte[] semua(InputStream i) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        if (i != null) try (InputStream x = i) { byte[] b = new byte[16384]; for (int n; (n = x.read(b)) > 0; ) o.write(b, 0, n); }
        return o.toByteArray();
    }

    private static JSONObject hasil(HttpURLConnection c) throws IOException {
        int k = c.getResponseCode();
        JSONObject j;
        try { j = new JSONObject(new String(semua(k < 400 ? c.getInputStream() : c.getErrorStream()), StandardCharsets.UTF_8)); } catch (JSONException e) { throw new IOException("NAS tidak menjawab dengan benar."); }
        if (k != 200) throw new IOException(j.optString("error", "NAS tidak menjawab."));
        return j;
    }

    JSONObject ambil(String jalur) throws IOException { return hasil(sambung(jalur, "GET")); }

    JSONObject kirim(String jalur, JSONObject isi) throws IOException {
        HttpURLConnection c = sambung(jalur, "POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        try (OutputStream o = c.getOutputStream()) { o.write(isi.toString().getBytes(StandardCharsets.UTF_8)); }
        return hasil(c);
    }

    /** Download ke file sementara dulu; mengembalikan SHA-256 isinya. */
    String unduh(String jalur, File tuju, Maju m) throws IOException {
        HttpURLConnection c = sambung(jalur, "GET");
        if (c.getResponseCode() != 200) hasil(c);
        long total = c.getContentLengthLong(), sudah = 0;
        if (total > cache.getUsableSpace() - 200_000_000L) throw new IOException("Ruang di HP tidak cukup.");
        File t = new File(tuju.getPath() + ".sebagian");
        try {
            MessageDigest h = MessageDigest.getInstance("SHA-256");
            try (InputStream i = c.getInputStream(); OutputStream o = new FileOutputStream(t)) { byte[] b = new byte[65536]; for (int n; (n = i.read(b)) > 0; ) { o.write(b, 0, n); h.update(b, 0, n); m.naik(sudah += n, total); } }
            if (total >= 0 && sudah != total || !t.renameTo(tuju)) throw new IOException("Download terputus, coba lagi.");
            return heks(h.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        } finally { t.delete(); }
    }

    static String heks(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }

    static String namaAman(String n) { return n.equals(CATATAN) ? "_" + n : n.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_"); }

    static JSONObject baca(File dir) {
        try (InputStream i = new FileInputStream(new File(dir, CATATAN))) { return new JSONObject(new String(semua(i), StandardCharsets.UTF_8)); } catch (IOException | JSONException e) { return null; }
    }

    static void tulis(File dir, JSONObject j) throws IOException { try (OutputStream o = new FileOutputStream(new File(dir, CATATAN))) { o.write(j.toString().getBytes(StandardCharsets.UTF_8)); } }

    static boolean berubah(File dir, JSONObject j) { File f = new File(dir, j.optString("file")); return f.isFile() && (f.lastModified() != j.optLong("lokalW") || f.length() != j.optLong("lokalU")); }

    /** Siapkan file NAS di cache HP. Versi yang sudah ada dan masih sama tidak di-download ulang. */
    File siapkan(String p, Maju m) throws IOException, JSONException {
        JSONObject i = ambil("/api/lokal?p=" + Uri.encode(p));
        if (i.getBoolean("dir")) throw new IOException("Itu folder.");
        File dir;
        try { dir = new File(new File(cache, "berkas"), heks(MessageDigest.getInstance("SHA-256").digest(p.getBytes(StandardCharsets.UTF_8))).substring(0, 16)); } catch (java.security.NoSuchAlgorithmException e) { throw new IOException(e); }
        dir.mkdirs();
        File f = new File(dir, namaAman(i.getString("nama")));
        JSONObject j = baca(dir);
        boolean sama = j != null && f.isFile() && j.optDouble("w") == i.getDouble("w") && j.optLong("ukuran") == i.getLong("ukuran");
        if (!sama && !(j != null && f.isFile() && j.optBoolean("edit") && berubah(dir, j))) {
            unduh("/unduh?p=" + Uri.encode(p), f, m);
            j = new JSONObject().put("p", p).put("w", i.getDouble("w")).put("ukuran", i.getLong("ukuran")).put("file", f.getName()).put("lokalW", f.lastModified()).put("lokalU", f.length());
        }
        tulis(dir, j.put("edit", i.getBoolean("edit")).put("dibuka", System.currentTimeMillis()));
        return f;
    }

    /** Kirim balik file yang diubah aplikasi lain. Mengembalikan jawaban server. */
    JSONObject simpan(File dir, JSONObject j, Maju m) throws IOException, JSONException {
        File f = new File(dir, j.getString("file"));
        long w = f.lastModified(), u = f.length(), ada = 0;
        String p = j.getString("p");
        int g = p.lastIndexOf('/');
        JSONObject x = kirim("/api/unggah/mulai", new JSONObject().put("p", p.substring(0, g)).put("nama", p.substring(g + 1)).put("ukuran", u));
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            while (ada < u) {
                byte[] b = new byte[(int) Math.min(x.getLong("potong"), u - ada)];
                r.seek(ada);
                r.readFully(b);
                HttpURLConnection c = sambung("/api/unggah?id=" + x.getString("id") + "&dari=" + ada, "PUT");
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = c.getOutputStream()) { o.write(b); }
                ada = hasil(c).getLong("ada");
                m.naik(ada, u);
            }
        }
        if (f.lastModified() != w || f.length() != u) throw new IOException("File masih berubah.");
        JSONObject h = kirim("/api/unggah/selesai", new JSONObject().put("id", x.getString("id")).put("timpa", new JSONObject().put("w", j.getDouble("w")).put("ukuran", j.getLong("ukuran"))));
        tulis(dir, j.put("p", h.getString("p")).put("w", h.getDouble("w")).put("ukuran", h.getLong("ukuran")).put("lokalW", w).put("lokalU", u));
        return h;
    }

    static void hapus(File f) { File[] d = f.listFiles(); if (d != null) for (File x : d) hapus(x); f.delete(); }
}
