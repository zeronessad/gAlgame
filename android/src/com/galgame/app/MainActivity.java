package com.galgame.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.InputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public final class MainActivity extends Activity {
    private static final int REQ_FILE_CHOOSER = 1001;

    private FrameLayout rootLayout;
    private WebView webView;
    private LocalBridgeServer bridgeServer;
    private AndroidBridge androidBridge;
    private ValueCallback<Uri[]> filePathCallback;
    private int filePickerGeneration;
    private final List<File> stagedImports = new ArrayList<>();
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private long lastBackPressMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        // The launch theme already covers the window until the opaque WebView draws.
        rootLayout.setFitsSystemWindows(true);
        setContentView(rootLayout);

        androidBridge = new AndroidBridge(this);
        bridgeServer = new LocalBridgeServer(getAssets(), androidBridge::receiveDownload, getPackageResourcePath());
        int port;
        try {
            port = bridgeServer.start();
        } catch (Exception e) {
            Toast.makeText(this, "启动本地服务失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        webView.setBackgroundColor(Color.parseColor("#F8F9FB"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setHorizontalScrollBarEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(androidBridge, "AndroidBridge");

        final String localOrigin = "http://127.0.0.1:" + port;
        webView.setWebViewClient(new AppWebViewClient(this, localOrigin));
        webView.setWebChromeClient(new AppWebChromeClient(this));

        rootLayout.addView(webView);
        webView.loadUrl(localOrigin + "/");
    }

    static final class AppWebViewClient extends WebViewClient {
        private final MainActivity activity;
        private final String localOrigin;

        AppWebViewClient(MainActivity activity, String localOrigin) {
            this.activity = activity;
            this.localOrigin = localOrigin;
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            // Once the opaque first frame is ready the splash drawable would
            // only add a redundant full-resolution fill on every frame.
            if (url.startsWith(localOrigin + "/")) activity.getWindow().setBackgroundDrawable(null);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return false;
            String url = uri.toString();
            if (url.equals(localOrigin) || url.startsWith(localOrigin + "/") || "about:blank".equals(url)
                    || url.startsWith("blob:" + localOrigin + "/")) {
                return false;
            }
            if (!request.isForMainFrame() || !("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) return true;
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {}
            return true;
        }
    }

    static final class AppWebChromeClient extends WebChromeClient {
        private final MainActivity activity;

        AppWebChromeClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (activity.filePathCallback != null) {
                activity.filePathCallback.onReceiveValue(null);
            }
            activity.filePathCallback = callback;
            activity.filePickerGeneration++;

            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");

            if (params != null) {
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                String[] accepts = params.getAcceptTypes();
                if (accepts != null && accepts.length == 1 && accepts[0] != null) {
                    String a = accepts[0].trim();
                    if (a.startsWith("image/") || a.startsWith("audio/")) {
                        intent.setType(a);
                    }
                }
            }

            try {
                activity.startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE_CHOOSER);
                return true;
            } catch (Exception e) {
                activity.filePathCallback = null;
                Toast.makeText(activity, "无法打开文件选择器", Toast.LENGTH_SHORT).show();
                return false;
            }
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (activity.customFullscreenView != null) {
                callback.onCustomViewHidden();
                return;
            }
            activity.customFullscreenView = view;
            activity.customViewCallback = callback;
            activity.rootLayout.addView(view, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
            ));
            activity.webView.setVisibility(View.GONE);
        }

        @Override
        public void onHideCustomView() {
            if (activity.customFullscreenView == null) return;
            activity.rootLayout.removeView(activity.customFullscreenView);
            activity.customFullscreenView = null;
            activity.webView.setVisibility(View.VISIBLE);
            if (activity.customViewCallback != null) {
                activity.customViewCallback.onCustomViewHidden();
                activity.customViewCallback = null;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER || filePathCallback == null) return;

        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                results = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) {
                    results[i] = clip.getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        ValueCallback<Uri[]> callback = filePathCallback;
        filePathCallback = null;
        if (results != null && results.length == 1 && ContentResolver.SCHEME_CONTENT.equals(results[0].getScheme())) {
            Uri selected = results[0];
            int generation = filePickerGeneration;
            new Thread(() -> {
                File staged = stageLargeZip(selected);
                runOnUiThread(() -> {
                    if (isDestroyed()) {
                        removeStagedZip(staged);
                        return;
                    }
                    if (generation != filePickerGeneration) {
                        removeStagedZip(staged);
                        callback.onReceiveValue(null);
                        return;
                    }
                    if (staged != null) stagedImports.add(staged);
                    callback.onReceiveValue(new Uri[]{staged == null ? selected : Uri.fromFile(staged)});
                });
            }, "galgame-zip-staging").start();
        } else callback.onReceiveValue(results);
    }

    private File stageLargeZip(Uri source) {
        final long limit = 1056L * 1024L * 1024L;
        ContentResolver resolver = getContentResolver();
        File target = null;
        try (Cursor cursor = resolver.query(source,
                new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (cursor == null || !cursor.moveToFirst() || cursor.isNull(0) || cursor.isNull(1)) return null;
            String name = new File(cursor.getString(0)).getName();
            long expected = cursor.getLong(1);
            if (!name.toLowerCase(java.util.Locale.ROOT).endsWith(".zip")
                    || expected < 16L * 1024L * 1024L || expected > limit
                    || getCacheDir().getUsableSpace() < expected + 64L * 1024L * 1024L) return null;

            File cache = new File(getCacheDir(), "zip-imports");
            if (!cache.isDirectory() && !cache.mkdir()) return null;
            File[] directories = cache.listFiles();
            long staleBefore = System.currentTimeMillis() - 24L * 60L * 60L * 1000L;
            if (directories != null) for (File directory : directories) {
                if (directory.lastModified() >= staleBefore) continue;
                File[] files = directory.listFiles();
                if (files != null) for (File file : files) file.delete();
                directory.delete();
            }
            File directory = new File(cache, UUID.randomUUID().toString());
            if (!directory.mkdir()) return null;
            target = new File(directory, name);
            runOnUiThread(() -> Toast.makeText(this, "正在准备大型 ZIP 文件", Toast.LENGTH_SHORT).show());
            try (InputStream in = resolver.openInputStream(source); OutputStream out = new FileOutputStream(target)) {
                if (in == null) throw new java.io.IOException("Selected ZIP cannot be opened");
                byte[] buffer = new byte[256 * 1024];
                long total = 0;
                for (int read; (read = in.read(buffer)) != -1; ) {
                    total += read;
                    if (total > expected || Thread.currentThread().isInterrupted())
                        throw new java.io.IOException("Selected ZIP changed or was cancelled");
                    out.write(buffer, 0, read);
                }
                if (total != expected) throw new java.io.IOException("Selected ZIP is incomplete");
            }
            return target;
        } catch (Exception ignored) {
            removeStagedZip(target);
            return null;
        }
    }

    private static void removeStagedZip(File target) {
        if (target == null) return;
        target.delete();
        target.getParentFile().delete();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (customFullscreenView != null && customViewCallback != null) {
            customViewCallback.onCustomViewHidden();
            return;
        }
        if (webView != null) {
            webView.evaluateJavascript("window.__galgameHandleBack ? window.__galgameHandleBack() : false", value -> {
                if ("true".equals(value)) return;
                long now = System.currentTimeMillis();
                if (now - lastBackPressMs < 2000L) {
                    finish();
                } else {
                    lastBackPressMs = now;
                    Toast.makeText(MainActivity.this, "再按一次返回键退出 gAlgame", Toast.LENGTH_SHORT).show();
                }
            });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.evaluateJavascript("window.__galgameSetBackground && window.__galgameSetBackground(true)", null);
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            webView.evaluateJavascript("window.__galgameSetBackground && window.__galgameSetBackground(false)", null);
        }
    }

    @Override
    protected void onDestroy() {
        if (androidBridge != null) androidBridge.clearPendingFile();
        if (webView != null) {
            rootLayout.removeView(webView);
            webView.destroy();
            webView = null;
        }
        if (bridgeServer != null) {
            bridgeServer.stop();
            bridgeServer = null;
        }
        for (File staged : stagedImports) removeStagedZip(staged);
        stagedImports.clear();
        super.onDestroy();
    }

    static final class AndroidBridge {
        private final MainActivity activity;
        private String pendingToken, pendingName, pendingMime;
        private long pendingSize, pendingSince;

        AndroidBridge(MainActivity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public void releaseImportedZip(String name, long size, long modified) {
            activity.runOnUiThread(() -> {
                for (int i = 0; i < activity.stagedImports.size(); i++) {
                    File file = activity.stagedImports.get(i);
                    if (file.getName().equals(name) && file.length() == size && file.lastModified() == modified) {
                        removeStagedZip(activity.stagedImports.remove(i));
                        return;
                    }
                }
            });
        }

        @JavascriptInterface
        public String getRuntimeInfo() {
            return "android";
        }

        @JavascriptInterface
        @SuppressWarnings("deprecation")
        public void setThemeColor(String hex, boolean isDark) {
            activity.runOnUiThread(() -> {
                try {
                    int color = Color.parseColor(hex);
                    activity.getWindow().setStatusBarColor(color);
                    activity.getWindow().setNavigationBarColor(color);
                    activity.webView.setBackgroundColor(color);
                    View decor = activity.getWindow().getDecorView();
                    int flags = decor.getSystemUiVisibility();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        if (isDark) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        else flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        if (isDark) flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        else flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                    decor.setSystemUiVisibility(flags);
                } catch (Exception ignored) {}
            });
        }

        // Only the application's WebView can issue this one-use capability.
        // Send the Blob directly through loopback instead of copying it through
        // the UI bridge in thousands of Base64 strings and a second temp file.
        @JavascriptInterface
        public synchronized String beginDownload(String filename, String mimeType, long size) {
            long now = android.os.SystemClock.elapsedRealtime();
            if (pendingToken != null && now - pendingSince < 60000) return "";
            if (size < 0 || size > 1056L * 1024 * 1024) return "";
            pendingToken = UUID.randomUUID().toString();
            pendingName = filename;
            pendingMime = mimeType;
            pendingSize = size;
            pendingSince = now;
            return pendingToken;
        }

        @JavascriptInterface
        public synchronized void cancelDownload(String token) {
            if (pendingToken != null && pendingToken.equals(token)) clearPendingFile();
        }

        synchronized void clearPendingFile() {
            pendingToken = pendingName = pendingMime = null;
            pendingSize = pendingSince = 0;
        }

        boolean receiveDownload(String token, long length, InputStream source) throws Exception {
            String filename, mime;
            synchronized (this) {
                if (pendingToken == null || !pendingToken.equals(token) || length != pendingSize
                        || android.os.SystemClock.elapsedRealtime() - pendingSince > 60000) return false;
                filename = pendingName;
                mime = pendingMime;
                clearPendingFile();
            }
            notice("已保存：" + saveDownload(filename, mime, source, length));
            return true;
        }

        private String saveDownload(String filename, String mimeType, InputStream source, long length) throws Exception {
            String safeName = (filename == null ? "" : filename.trim()).replaceAll("[<>:\"/\\\\|?*]", "_");
            if (safeName.isEmpty() || safeName.equals(".") || safeName.equals("..")) safeName = "galgame-export.bin";
            String mime = (mimeType == null || mimeType.trim().isEmpty()) ? "application/octet-stream" : mimeType;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/gAlgame");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                ContentResolver resolver = activity.getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("无法创建下载文件");
                try {
                    try (OutputStream output = resolver.openOutputStream(uri)) {
                        if (output == null) throw new IllegalStateException("无法写入下载文件");
                        copy(source, output, length);
                    }
                    ContentValues finished = new ContentValues();
                    finished.put(MediaStore.Downloads.IS_PENDING, 0);
                    if (resolver.update(uri, finished, null, null) != 1) throw new java.io.IOException("无法完成下载");
                } catch (Exception e) {
                    resolver.delete(uri, null, null);
                    throw e;
                }
                return "Downloads/gAlgame/" + safeName;
            }
            File directory = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "gAlgame");
            if (!directory.exists() && !directory.mkdirs()) directory = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (directory == null) throw new java.io.IOException("无可用的下载目录");
            File target = new File(directory, safeName);
            int dot = safeName.lastIndexOf('.');
            String base = dot > 0 ? safeName.substring(0, dot) : safeName;
            String ext = dot > 0 ? safeName.substring(dot) : "";
            for (int i = 1; !target.createNewFile(); ++i) {
                target = new File(directory, base + " (" + i + ")" + ext);
            }
            try (OutputStream output = new FileOutputStream(target)) {
                copy(source, output, length);
            } catch (Exception e) {
                target.delete();
                throw e;
            }
            return target.getAbsolutePath();
        }

        private void copy(InputStream source, OutputStream output, long remaining) throws Exception {
            byte[] buffer = new byte[65536];
            while (remaining > 0) {
                int read = source.read(buffer, 0, (int)Math.min(remaining, buffer.length));
                if (read < 0) throw new java.io.EOFException("下载中断");
                output.write(buffer, 0, read);
                remaining -= read;
            }
            output.flush();
        }

        private void notice(String message) {
            activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
        }
    }
}
