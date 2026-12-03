package com.siddhesh.kakeibo;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Kakeibo: a fully offline app. The UI lives in assets/ and talks to this class through the
 * "Android" JavaScript bridge. Data is stored only in this app's private storage.
 * Every native call is wrapped so a failure is reported to the UI instead of crashing the app.
 */
public class MainActivity extends Activity {
    private static final String TAG = "Kakeibo";
    private static final int FILE_CHOOSER = 1001;
    private static final String LEDGER = "ledger.json";
    private static final int SNAPSHOTS = 5;
    private static final long SNAPSHOT_SPACING_MS = 60L * 60L * 1000L; // older snapshots at most once an hour

    private WebView web;
    private WebView printView;
    private ValueCallback<Uri[]> fileCallback;
    private final Object fileLock = new Object();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            setupWebView();
        } catch (Throwable t) {
            Log.e(TAG, "Startup failed", t);
            TextView tv = new TextView(this);
            tv.setPadding(48, 96, 48, 48);
            tv.setText("Kakeibo could not start the screen on this phone. Please make sure \"Android System WebView\" is updated in the Play Store, then reopen the app. Your data is safe.");
            setContentView(tv);
        }
    }

    private void setupWebView() {
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); // assets are still readable; nothing else on disk is
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setBackgroundColor(Color.parseColor("#FAFAF8"));
        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                // stay inside the app; there is no internet access at all
                return u == null || !"file".equals(u.getScheme());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // The page engine crashed or was killed for memory. Rebuild instead of crashing the app.
                try {
                    if (view == printView) {
                        printView = null;
                        view.destroy();
                        return true;
                    }
                    if (view == web) {
                        web = null;
                        view.destroy();
                        recreate();
                    }
                } catch (Throwable t) {
                    Log.e(TAG, "Recovery failed", t);
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                try {
                    if (fileCallback != null) fileCallback.onReceiveValue(null);
                    fileCallback = callback;
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(Intent.createChooser(i, "Choose your Kakeibo Excel backup"), FILE_CHOOSER);
                    return true;
                } catch (Throwable t) {
                    Log.e(TAG, "File chooser failed", t);
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }
        });

        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_CHOOSER) return;
        try {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            }
        } catch (Throwable t) {
            Log.e(TAG, "File result failed", t);
            try { if (fileCallback != null) fileCallback.onReceiveValue(null); } catch (Throwable ignored) { }
        }
        fileCallback = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web == null) { finish(); return; }
        try {
            web.evaluateJavascript("(window.kbBack && window.kbBack()) ? '1' : '0'", new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    if (!"\"1\"".equals(value)) moveTaskToBack(true);
                }
            });
        } catch (Throwable t) {
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        runJs("window.kbOnPause && window.kbOnPause()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        runJs("window.kbOnResume && window.kbOnResume()");
    }

    @Override
    protected void onDestroy() {
        try {
            if (printView != null) { printView.destroy(); printView = null; }
            if (web != null) { web.destroy(); web = null; }
        } catch (Throwable ignored) { }
        super.onDestroy();
    }

    private void runJs(String js) {
        try { if (web != null) web.evaluateJavascript(js, null); } catch (Throwable ignored) { }
    }

    /* ---------------- storage helpers ---------------- */

    private File dataFile(String name) { return new File(getFilesDir(), name); }

    private static String readFile(File f) throws Exception {
        if (!f.exists()) return null;
        try (InputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void copyFile(File from, File to) throws Exception {
        File tmp = new File(to.getPath() + ".tmp");
        try (InputStream in = new FileInputStream(from); FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.getFD().sync();
        }
        if (!tmp.renameTo(to)) throw new Exception("rename failed");
    }

    private File snap(int i) { return dataFile("ledger.snap" + i + ".json"); }

    /** Keep the previous save in slot 0, and an hourly trail of older versions in slots 1..4. */
    private void rotateSnapshots(File current) throws Exception {
        if (!current.exists() || current.length() == 0) return;
        File s1 = snap(1);
        if (!s1.exists() || System.currentTimeMillis() - s1.lastModified() > SNAPSHOT_SPACING_MS) {
            File last = snap(SNAPSHOTS - 1);
            if (last.exists() && !last.delete()) Log.w(TAG, "could not delete oldest snapshot");
            for (int i = SNAPSHOTS - 2; i >= 1; i--) {
                File f = snap(i);
                if (f.exists() && !f.renameTo(snap(i + 1))) Log.w(TAG, "could not move snapshot " + i);
            }
            copyFile(current, s1);
        }
        copyFile(current, snap(0));
    }

    /* ---------------- JavaScript bridge ---------------- */

    private class Bridge {
        @JavascriptInterface
        public String load() {
            synchronized (fileLock) {
                try { return readFile(dataFile(LEDGER)); } catch (Throwable t) { Log.e(TAG, "load", t); return null; }
            }
        }

        @JavascriptInterface
        public String loadSnapshot(int i) {
            if (i < 0 || i >= SNAPSHOTS) return null;
            synchronized (fileLock) {
                try { return readFile(snap(i)); } catch (Throwable t) { return null; }
            }
        }

        /** Atomic save: write a temp file, flush to disk, then rename over the old file. */
        @JavascriptInterface
        public String save(String json) {
            if (json == null || json.length() > 60_000_000) return "err:invalid data";
            synchronized (fileLock) {
                try {
                    File target = dataFile(LEDGER);
                    File tmp = dataFile(LEDGER + ".tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) {
                        out.write(json.getBytes(StandardCharsets.UTF_8));
                        out.getFD().sync();
                    }
                    try { rotateSnapshots(target); } catch (Throwable t) { Log.w(TAG, "snapshot", t); }
                    if (!tmp.renameTo(target)) {
                        copyFile(tmp, target);
                        if (!tmp.delete()) Log.w(TAG, "tmp not deleted");
                    }
                    return "ok";
                } catch (Throwable t) {
                    Log.e(TAG, "save", t);
                    return "err:" + t.getClass().getSimpleName();
                }
            }
        }

        /** Saves a file into Downloads/Kakeibo. Returns "ok:<content uri>" or "err:<reason>". */
        @JavascriptInterface
        public String saveFile(String name, String base64, String mime) {
            try {
                String safeName = (name == null ? "Kakeibo" : name).replaceAll("[^A-Za-z0-9._ -]", "_");
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                ContentResolver cr = getContentResolver();
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Kakeibo");
                cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) return "err:storage unavailable";
                try (OutputStream out = cr.openOutputStream(uri)) {
                    if (out == null) return "err:cannot write";
                    out.write(bytes);
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, done, null, null);
                return "ok:" + uri.toString();
            } catch (Throwable t) {
                Log.e(TAG, "saveFile", t);
                return "err:" + t.getClass().getSimpleName();
            }
        }

        @JavascriptInterface
        public void shareFile(final String uri, final String mime) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent i = new Intent(Intent.ACTION_SEND);
                        i.setType(mime);
                        i.putExtra(Intent.EXTRA_STREAM, Uri.parse(uri));
                        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(Intent.createChooser(i, "Send backup to"));
                    } catch (Throwable t) {
                        Log.e(TAG, "share", t);
                    }
                }
            });
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Kakeibo", text));
                    } catch (Throwable t) {
                        Log.e(TAG, "copy", t);
                    }
                }
            });
        }

        /** Opens Android's print screen for the report; the user picks "Save as PDF". Works offline. */
        @JavascriptInterface
        public String printPdf(final String html, final String jobName) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (printView != null) { printView.destroy(); printView = null; }
                        final WebView pv = new WebView(MainActivity.this);
                        printView = pv;
                        pv.getSettings().setJavaScriptEnabled(false);
                        pv.getSettings().setAllowFileAccess(false);
                        pv.setWebViewClient(new WebViewClient() {
                            private boolean started = false;

                            @Override
                            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }

                            @Override
                            public void onPageFinished(WebView view, String url) {
                                if (started) return;
                                started = true;
                                try {
                                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                                    PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                                    PrintAttributes attrs = new PrintAttributes.Builder()
                                            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                                            .build();
                                    pm.print(jobName, adapter, attrs);
                                } catch (Throwable t) {
                                    Log.e(TAG, "print", t);
                                }
                            }
                        });
                        pv.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
                    } catch (Throwable t) {
                        Log.e(TAG, "printPdf", t);
                    }
                }
            });
            return "ok";
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void setTheme(final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Window w = getWindow();
                        int bg = Color.parseColor(dark ? "#141413" : "#FAFAF8");
                        w.setStatusBarColor(bg);
                        w.setNavigationBarColor(Color.parseColor(dark ? "#1D1D1C" : "#FFFFFF"));
                        if (web != null) web.setBackgroundColor(bg);
                        View decor = w.getDecorView();
                        int flags = decor.getSystemUiVisibility();
                        int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        decor.setSystemUiVisibility(dark ? (flags & ~light) : (flags | light));
                    } catch (Throwable t) {
                        Log.e(TAG, "theme", t);
                    }
                }
            });
        }
    }
}
