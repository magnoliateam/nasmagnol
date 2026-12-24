package id.magnoliateam.aksesnas;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Locale;

/** Meminjamkan file di cache ke aplikasi lain. Cuma yang diberi izin per file yang bisa membacanya. */
public class Berkas extends ContentProvider {
    static Uri uri(File f) {
        return new Uri.Builder().scheme("content").authority("id.magnoliateam.aksesnas.berkas").appendPath(f.getParentFile().getName()).appendPath(f.getName()).build();
    }

    static String tipe(String nama) {
        String t = MimeTypeMap.getSingleton().getMimeTypeFromExtension(nama.substring(nama.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
        return t == null ? "application/octet-stream" : t;
    }

    private File file(Uri u) throws FileNotFoundException {
        try {
            File akar = new File(getContext().getCacheDir(), "berkas").getCanonicalFile();
            if (u.getPathSegments().size() != 2) throw new FileNotFoundException();
            File f = new File(new File(akar, u.getPathSegments().get(0)), u.getPathSegments().get(1)).getCanonicalFile();
            if (!f.getParentFile().getParentFile().equals(akar) || !f.isFile() || f.getName().equals(Nas.CATATAN)) throw new FileNotFoundException();
            return f;
        } catch (IOException | NullPointerException e) {
            throw new FileNotFoundException();
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri u) { return tipe(String.valueOf(u.getLastPathSegment())); }
    @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException { return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.parseMode(mode)); }

    @Override
    public Cursor query(Uri u, String[] kolom, String s, String[] a, String o) {
        try {
            File f = file(u);
            MatrixCursor c = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
            c.addRow(new Object[] {f.getName(), f.length()});
            return c;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
