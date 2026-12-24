package id.magnoliateam.aksesnas;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** Jendela ke web Akses NAS, plus buka/bagikan file di aplikasi HP, simpan balik, download, dan update. */
public class MainActivity extends Activity {
    private static final int PILIH = 1;
    private WebView web;
    private FrameLayout akar;
    private View layarPenuh;
    private WebChromeClient.CustomViewCallback tutupPenuh;
    private ValueCallback<Uri[]> tungguFile;
    private Nas nas;
    private String asal;
    private volatile boolean diRumah; // halaman yang tampil memang dari NAS
    private String tautan;
    private final ExecutorService kerja = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        asal = getString(R.string.alamat);
        nas = new Nas(asal, getCacheDir());
        akar = new FrameLayout(this);
        akar.setBackgroundColor(getColor(R.color.latar));
        setContentView(akar);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            akar.setOnApplyWindowInsetsListener((v, i) -> {
                android.graphics.Insets s = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                if (layarPenuh == null) v.setPadding(s.left, s.top, s.right, s.bottom); else v.setPadding(0, 0, 0, 0);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::kembali);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        pasangWeb();
        terimaTautan(getIntent());
        kerja.execute(this::bersihkan);
    }

    private void pasangWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        akar.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " AksesAndroid/" + versi());
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.addJavascriptInterface(new Jembatan(), "AksesAndroid");
        web.setDownloadListener((url, ua, posisi, tipe, n) -> simpanKeHp(url, posisi, tipe));
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) { diRumah = punya(Uri.parse(url)); }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (punya(r.getUrl())) return false;
                if ("https".equals(r.getUrl().getScheme()) && r.isForMainFrame()) mulai(new Intent(Intent.ACTION_VIEW, r.getUrl()));
                return true;
            }

            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (!r.isForMainFrame()) return;
                diRumah = false;
                v.loadDataWithBaseURL(null, "<!DOCTYPE html><meta name=viewport content='width=device-width'><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#131218;color:#f3f2f7;font:16px sans-serif;text-align:center}p{color:#a09eac;padding:0 24px}a{display:inline-block;padding:13px 24px;border-radius:11px;background:#6d3df0;color:#fff;text-decoration:none}</style><div><h2>NAS tidak terjangkau</h2><p>Cek internet HP, dan pastikan NAS di rumah nyala.</p><a href='" + asal + "/'>Coba lagi</a></div>", "text/html", "utf-8", null);
            }

            @Override public void onPageFinished(WebView v, String url) { if (diRumah) bukaTautan(); }

            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { akar.removeView(v); v.destroy(); pasangWeb(); return true; }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (tungguFile != null) tungguFile.onReceiveValue(null);
                tungguFile = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i, PILIH); return true; } catch (ActivityNotFoundException e) { tungguFile = null; return false; }
            }

            @Override public void onShowCustomView(View v, CustomViewCallback cb) {
                layarPenuh = v;
                tutupPenuh = cb;
                v.setBackgroundColor(Color.BLACK);
                akar.addView(v, new FrameLayout.LayoutParams(-1, -1));
                bilah(false);
            }

            @Override public void onHideCustomView() {
                if (layarPenuh == null) return;
                akar.removeView(layarPenuh);
                layarPenuh = null;
                tutupPenuh.onCustomViewHidden();
                bilah(true);
            }
        });
        web.loadUrl(asal + "/");
    }

    @SuppressWarnings("deprecation")
    private void bilah(boolean tampil) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (tampil) c.show(WindowInsets.Type.systemBars());
            else { c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); c.hide(WindowInsets.Type.systemBars()); }
            akar.requestApplyInsets();
        } else getWindow().getDecorView().setSystemUiVisibility(tampil ? 0 : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private boolean punya(Uri u) { Uri a = Uri.parse(asal); return a.getScheme().equals(u.getScheme()) && a.getEncodedAuthority().equals(u.getEncodedAuthority()); }

    String versi() { try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException e) { return "0"; } }

    private boolean mulai(Intent i) { try { startActivity(i); return true; } catch (ActivityNotFoundException e) { return false; } }

    /* ---------- kabar ke halaman ---------- */
    private void kabar(String jenis, String teks, long sudah, long total) {
        try {
            String j = new JSONObject().put("jenis", jenis).put("teks", teks).put("sudah", sudah).put("total", total).toString();
            runOnUiThread(() -> { if (diRumah) web.evaluateJavascript("window.kabarHp&&kabarHp(" + j.replace("\u2028", " ").replace("\u2029", " ") + ")", null); });
        } catch (JSONException e) { /* tidak mungkin */ }
    }

    private Nas.Maju maju(String teks) { long[] w = {0}; return (s, t) -> { long k = SystemClock.elapsedRealtime(); if (k - w[0] > 250) { w[0] = k; kabar("maju", teks, s, Math.max(t, 1)); } }; }

    private void salah(Exception e) { kabar("salah", e instanceof java.net.UnknownHostException || e instanceof java.net.SocketException || e instanceof java.net.SocketTimeoutException || e.getMessage() == null ? "Koneksi ke NAS terputus, coba lagi." : e.getMessage(), 0, 0); }

    /* ---------- buka & bagikan ---------- */
    private void bukaFile(String p, boolean bagikan) {
        String nama = p.substring(p.lastIndexOf('/') + 1);
        if (nama.matches("(?i).*\\.(apk|apks|xapk|apkm)$")) { kabar("salah", "Aplikasi tidak dibuka otomatis. Pakai Download kalau memang mau dipasang.", 0, 0); return; }
        kerja.execute(() -> {
            try {
                File f = nas.siapkan(p, maju((bagikan ? "Menyiapkan " : "Membuka ") + nama));
                JSONObject j = Nas.baca(f.getParentFile());
                boolean edit = !bagikan && j != null && j.optBoolean("edit");
                Uri u = Berkas.uri(f);
                String tipe = Berkas.tipe(f.getName());
                int izin = Intent.FLAG_GRANT_READ_URI_PERMISSION | (edit ? Intent.FLAG_GRANT_WRITE_URI_PERMISSION : 0);
                Intent i;
                if (bagikan) {
                    Intent k = new Intent(Intent.ACTION_SEND).setType(tipe).putExtra(Intent.EXTRA_STREAM, u).addFlags(izin);
                    k.setClipData(ClipData.newRawUri(null, u));
                    i = Intent.createChooser(k, null).addFlags(izin);
                } else i = new Intent(Intent.ACTION_VIEW).setDataAndType(u, tipe).addFlags(izin);
                runOnUiThread(() -> { if (mulai(i)) kabar("beres", "", 0, 0); else kabar("salah", "Belum ada aplikasi di HP yang bisa membuka file ini.", 0, 0); });
            } catch (IOException | JSONException e) { salah(e); }
        });
    }

    /** Dipanggil tiap kembali ke aplikasi: file yang diubah aplikasi lain dikirim balik ke NAS. */
    private void simpanBalik() {
        File[] d = new File(getCacheDir(), "berkas").listFiles();
        if (d == null || CookieManager.getInstance().getCookie(asal) == null) return;
        for (File dir : d) {
            JSONObject j = Nas.baca(dir);
            if (j == null || !j.optBoolean("edit") || !Nas.berubah(dir, j)) continue;
            String nama = j.optString("file");
            try {
                JSONObject h = nas.simpan(dir, j, maju("Menyimpan " + nama + " ke NAS"));
                if (h.getBoolean("bentrok")) kabar("salah", "File di NAS sudah diubah orang lain. Versi kamu disimpan sebagai " + h.getString("nama") + ".", 0, 0);
                else kabar("beres", nama + " tersimpan ke NAS", 0, 0);
            } catch (IOException | JSONException e) { kabar("salah", nama + " belum tersimpan ke NAS. Dicoba lagi saat aplikasi dibuka.", 0, 0); }
        }
    }

    private void bersihkan() {
        File[] d = new File(getCacheDir(), "berkas").listFiles();
        if (d != null) for (File dir : d) { JSONObject j = Nas.baca(dir); if (j == null || !(j.optBoolean("edit") && Nas.berubah(dir, j)) && System.currentTimeMillis() - j.optLong("dibuka") > 7 * 86400000L) Nas.hapus(dir); }
    }

    private void simpanKeHp(String url, String posisi, String tipe) {
        if (!punya(Uri.parse(url))) return;
        Matcher m = Pattern.compile("filename\\*=UTF-8''([^;]+)").matcher(posisi == null ? "" : posisi);
        String nama = Nas.namaAman(m.find() ? Uri.decode(m.group(1)) : android.webkit.URLUtil.guessFileName(url, posisi, tipe));
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url)).setTitle(nama).setMimeType(Berkas.tipe(nama)).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, nama);
            String k = CookieManager.getInstance().getCookie(asal);
            if (k != null) r.addRequestHeader("Cookie", k);
            getSystemService(DownloadManager.class).enqueue(r);
            Toast.makeText(this, "Download dimulai, hasilnya di folder Download", Toast.LENGTH_LONG).show();
        } catch (RuntimeException e) { Toast.makeText(this, "Download gagal dimulai", Toast.LENGTH_LONG).show(); }
    }

    /* ---------- update: Android menolak APK yang kunci tanda tangannya beda ---------- */
    private void pasangUpdate() {
        kerja.execute(() -> {
            try {
                JSONObject v = nas.ambil("/api/versi").getJSONObject("android");
                File dir = new File(new File(getCacheDir(), "berkas"), "update");
                dir.mkdirs();
                File f = new File(dir, "Akses-NAS-Android.apk");
                if (!nas.unduh("/software/android", f, maju("Memperbarui ke versi " + v.getString("versi"))).equals(v.getString("sha256"))) { f.delete(); throw new IOException("File update rusak di jalan, coba lagi."); }
                kabar("beres", "", 0, 0);
                Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(Berkas.uri(f), "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> mulai(i));
            } catch (IOException | JSONException e) { salah(e); }
        });
    }

    private class Jembatan {
        @JavascriptInterface public String versi() { return MainActivity.this.versi(); }
        @JavascriptInterface public void buka(String p) { if (diRumah && sah(p)) bukaFile(p, false); }
        @JavascriptInterface public void bagikan(String p) { if (diRumah && sah(p)) bukaFile(p, true); }
        @JavascriptInterface public void update() { if (diRumah) pasangUpdate(); }
        @JavascriptInterface public void nyala(boolean ya) { runOnUiThread(() -> { if (ya) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }); }
        private boolean sah(String p) { return p != null && p.length() <= 4000 && p.indexOf('/') > 0; }
    }

    /* ---------- tautan aksesnas://buka?p=... ---------- */
    private void terimaTautan(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"aksesnas".equals(u.getScheme())) return;
        String p = u.getQueryParameter("p");
        i.setData(null);
        if (p == null || p.length() > 4000 || p.indexOf('/') < 1) return;
        tautan = p;
        if (diRumah && web.getProgress() == 100) bukaTautan();
    }

    private void bukaTautan() {
        if (tautan == null) return;
        String p = tautan;
        tautan = null;
        new AlertDialog.Builder(this).setTitle("Buka file ini dari NAS?").setMessage(p).setPositiveButton("Buka", (d, w) -> bukaFile(p, false)).setNegativeButton("Batal", null).show();
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); terimaTautan(i); }

    @Override protected void onActivityResult(int kode, int hasil, Intent d) {
        super.onActivityResult(kode, hasil, d);
        if (kode != PILIH || tungguFile == null) return;
        Uri[] u = null;
        if (hasil == RESULT_OK && d != null) {
            if (d.getClipData() != null) { u = new Uri[d.getClipData().getItemCount()]; for (int n = 0; n < u.length; n++) u[n] = d.getClipData().getItemAt(n).getUri(); }
            else if (d.getData() != null) u = new Uri[] {d.getData()};
        }
        tungguFile.onReceiveValue(u);
        tungguFile = null;
    }

    @Override protected void onResume() { super.onResume(); web.onResume(); if (!kerja.isShutdown()) kerja.execute(this::simpanBalik); }
    @Override protected void onPause() { CookieManager.getInstance().flush(); super.onPause(); }
    @Override protected void onDestroy() { kerja.shutdown(); akar.removeAllViews(); web.destroy(); super.onDestroy(); }

    @Override @SuppressWarnings("deprecation") public void onBackPressed() { kembali(); }

    private void kembali() {
        if (layarPenuh != null) { tutupPenuh.onCustomViewHidden(); akar.removeView(layarPenuh); layarPenuh = null; bilah(true); return; }
        web.evaluateJavascript("!!(window.tombolKembali&&tombolKembali())", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }
}
