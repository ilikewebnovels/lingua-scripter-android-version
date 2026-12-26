package app.linguascripter.reader;

import android.content.*;
import android.content.pm.*;
import android.net.*;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

@CapacitorPlugin(name="Updates")
public class UpdatePlugin extends Plugin {
    private static final String REPO = "ilikewebnovels/lingua-scripter-android-version";
    private static final int LIMIT = 64 * 1024 * 1024;

    private static HttpsURLConnection open(String url) throws Exception {
        HttpsURLConnection conn = (HttpsURLConnection)new URL(url).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent", "Lingua-Scripter-Android");
        conn.setRequestProperty("Accept-Encoding", "identity");
        return conn;
    }

    private static boolean valid(File file, long size, String digest) throws Exception {
        if (!file.isFile() || file.length() != size) return false;
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[32768];
            for (int n; (n = in.read(buf)) != -1;) sha.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder("sha256:");
        for (byte b : sha.digest()) hex.append(String.format("%02x", b & 255));
        return digest.equals(hex.toString());
    }

    private static void download(String url, File file, long size, String digest) throws Exception {
        HttpsURLConnection conn = open(url);
        File part = new File(file.getParentFile(), "update.part");
        try {
            if (conn.getResponseCode() != 200) throw new IOException();
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[32768]; long total = 0;
                for (int n; (n = in.read(buf)) != -1;) {
                    if ((total += n) > size) throw new IOException();
                    out.write(buf, 0, n);
                }
            }
            if (!valid(part, size, digest) || !part.renameTo(file)) throw new IOException();
        } finally { conn.disconnect(); part.delete(); }
    }

    @PluginMethod public void check(PluginCall call) {
        new Thread(() -> {
            try { checkRelease(call); }
            catch (Exception e) { call.reject("Could not check or verify the update. Check your connection and retry."); }
        }).start();
    }

    @SuppressWarnings("deprecation")
    private synchronized void checkRelease(PluginCall call) throws Exception {
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        PackageInfo current = pm.getPackageInfo(ctx.getPackageName(), PackageManager.GET_SIGNATURES);
        boolean debug = (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        JSObject result = new JSObject();
        result.put("current", current.versionName);
        HttpsURLConnection conn = open("https://api.github.com/repos/" + REPO + "/releases/latest");
        JSONObject release;
        try { release = Wireless.read(conn); } finally { conn.disconnect(); }
        String tag = release.getString("tag_name");
        if (!tag.matches("v[0-9]+\\.[0-9]+(\\.[0-9]+)?") || release.getBoolean("prerelease") || release.getBoolean("draft")) throw new IOException();
        String version = tag.substring(1);
        File file = new File(ctx.getCacheDir(), "lingua-update.apk");
        if (!Versions.newer(version, current.versionName)) { file.delete(); call.resolve(result); return; }
        result.put("version", version);
        String name = "Lingua-Scripter-" + version + (debug ? "-debug.apk" : "-release.apk");
        JSONArray assets = release.getJSONArray("assets");
        JSONObject asset = null;
        for (int i=0; i<assets.length(); i++) {
            if (name.equals(assets.getJSONObject(i).getString("name"))) asset = assets.getJSONObject(i);
        }
        if (asset == null) throw new IOException();
        long size = asset.getLong("size");
        String digest = asset.getString("digest");
        if (size <= 0 || size > LIMIT || !digest.matches("sha256:[0-9a-f]{64}")) throw new IOException();
        if (!valid(file, size, digest)) {
            ConnectivityManager net = (ConnectivityManager)ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (!call.getBoolean("download", false) && net.isActiveNetworkMetered()) { call.resolve(result); return; }
            download("https://github.com/" + REPO + "/releases/download/" + tag + "/" + name, file, size, digest);
        }
        PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        if (apk == null || !current.packageName.equals(apk.packageName) || !version.equals(apk.versionName) ||
            apk.versionCode <= current.versionCode || current.signatures == null || current.signatures.length != 1 ||
            !Arrays.equals(current.signatures, apk.signatures)) {
            file.delete(); call.reject("Update identity mismatch. Keep your installed build and library."); return;
        }
        result.put("ready", true);
        if (version.equals(call.getString("install"))) {
            Intent intent;
            if (Build.VERSION.SDK_INT >= 26 && !pm.canRequestPackageInstalls()) {
                intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + current.packageName));
                result.put("permission", true);
            } else {
                Uri uri = FileProvider.getUriForFile(ctx, current.packageName + ".fileprovider", file);
                intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            getActivity().startActivity(intent);
        }
        call.resolve(result);
    }
}
