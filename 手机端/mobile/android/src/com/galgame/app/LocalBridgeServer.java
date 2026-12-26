package com.galgame.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.net.SocketTimeoutException;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

public final class LocalBridgeServer {
    private static final int MAX_BODY = 64 * 1024 * 1024;
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put(".html", "text/html");
        MIME.put(".js", "text/javascript");
        MIME.put(".mjs", "text/javascript");
        MIME.put(".css", "text/css");
        MIME.put(".json", "application/json");
        MIME.put(".svg", "image/svg+xml");
        MIME.put(".png", "image/png");
        MIME.put(".jpg", "image/jpeg");
        MIME.put(".jpeg", "image/jpeg");
        MIME.put(".webp", "image/webp");
        MIME.put(".woff2", "font/woff2");
        MIME.put(".woff", "font/woff");
        MIME.put(".ttf", "font/ttf");
        MIME.put(".otf", "font/otf");
        MIME.put(".mp3", "audio/mpeg");
        MIME.put(".wav", "audio/wav");
        MIME.put(".ogg", "audio/ogg");
    }

    interface DownloadHandler {
        boolean receive(String token, long length, InputStream source) throws Exception;
    }

    interface AssetSource {
        InputStream open(String name) throws IOException;
    }

    private final AssetSource assets;
    private final Set<Socket> clients = ConcurrentHashMap.newKeySet();
    private final Map<String, HttpURLConnection> upstream = new ConcurrentHashMap<>();
    private final DownloadHandler downloads;
    private final String assetTag;
    private ServerSocket serverSocket;
    private ThreadPoolExecutor pool;
    private volatile boolean running;
    private int port;

    LocalBridgeServer(AssetSource assets, DownloadHandler downloads, String apkPath) {
        this.assets = assets;
        this.downloads = downloads;
        File apk = new File(apkPath);
        assetTag = "\"" + apk.lastModified() + "-" + apk.length() + "-" + apkPath.hashCode() + "\"";
    }

    // WebView partitions IndexedDB, settings and media by the entire origin.
    // Opening a different port would silently present a new, empty library.
    static final int WORKSPACE_PORT = 17321;

    public int start() throws IOException {
        return start(WORKSPACE_PORT);
    }

    int start(int bindPort) throws IOException {
        ServerSocket listener = new ServerSocket();
        try {
            listener.setReuseAddress(true);
            listener.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), bindPort), 64);
        } catch (IOException e) {
            listener.close();
            throw e;
        }
        serverSocket = listener;
        port = listener.getLocalPort();
        running = true;
        // Chromium normally opens six same-origin connections. Release idle
        // workers between loading assets and making model requests.
        pool = new ThreadPoolExecutor(8, 8, 10L, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32));
        pool.allowCoreThreadTimeOut(true);
        new Thread(() -> {
            while (running) {
                try {
                    Socket socket = listener.accept();
                    clients.add(socket);
                    try {
                        if (!running) throw new RejectedExecutionException();
                        pool.execute(() -> handleClient(socket));
                    } catch (RejectedExecutionException busy) {
                        clients.remove(socket);
                        socket.close();
                    }
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        }, "galgame-loopback").start();
        return port;
    }

    public int getPort() {
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {}
        if (pool != null) pool.shutdownNow();
        for (Socket socket : clients) {
            try { socket.close(); } catch (IOException ignored) {}
        }
        clients.clear();
        if (!upstream.isEmpty()) {
            new Thread(() -> {
                for (HttpURLConnection conn : upstream.values()) conn.disconnect();
                upstream.clear();
            }, "galgame-close-proxies").start();
        }
    }

    void cancelProxy(String id) {
        HttpURLConnection conn = id == null ? null : upstream.get(id);
        if (conn != null) new Thread(conn::disconnect, "galgame-cancel-proxy").start();
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setTcpNoDelay(true);
            s.setSoTimeout(15_000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            OutputStream out = new BufferedOutputStream(s.getOutputStream(), 32768);

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            Map<String, String> headers = new HashMap<>();
            String line;
            int headerBytes = 0;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                headerBytes += line.length() + 2;
                if (headerBytes > 65536) { sendJson(out, 431, "{\"error\":\"请求头过长\"}"); return; }
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String k = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    String v = line.substring(colon + 1).trim();
                    headers.put(k, v);
                }
            }

            String pathOnly = rawTarget;
            int qIdx = pathOnly.indexOf('?');
            if (qIdx >= 0) pathOnly = pathOnly.substring(0, qIdx);
            String pathname;
            try {
                pathname = URLDecoder.decode(pathOnly, "UTF-8");
            } catch (Exception e) {
                sendJson(out, 400, "{\"error\":\"无效路径\"}");
                return;
            }

            if ("/api/health".equals(pathname)) {
                sendJson(out, 200, "{\"ok\":true,\"name\":\"gAlgame\",\"runtime\":\"android\"}");
                return;
            }

            if ("/api/android-proxy".equals(pathname) || "/api/android-download".equals(pathname)) {
                String origin = "http://127.0.0.1:" + port;
                if (!("127.0.0.1:" + port).equals(headers.get("host")) || !origin.equals(headers.get("origin"))) {
                    sendJson(out, 403, "{\"error\":\"仅允许应用内请求\"}");
                    return;
                }
                if (!"POST".equals(method)) {
                    sendJson(out, 405, "{\"error\":\"需要 POST 请求\"}");
                    return;
                }
                s.setSoTimeout(180_000);
                if ("/api/android-download".equals(pathname)) {
                    try {
                        long length = Long.parseLong(headers.get("content-length"));
                        if (headers.containsKey("transfer-encoding") ||
                            !downloads.receive(headers.get("x-download-token"), length, in)) {
                            sendJson(out, 403, "{\"error\":\"下载凭据无效或已过期\"}");
                        } else sendJson(out, 200, "{\"ok\":true}");
                    } catch (Exception error) {
                        sendJson(out, 500, "{\"error\":\"文件保存失败，请检查存储空间\"}");
                    }
                } else handleProxy(in, out, headers);
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendJson(out, 405, "{\"error\":\"不支持的方法\"}");
                return;
            }

            if (assetTag.equals(headers.get("if-none-match"))) {
                out.write(("HTTP/1.1 304 Not Modified\r\nETag: " + assetTag + "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return;
            }
            serveAsset(out, pathname, "HEAD".equals(method));
        } catch (Exception ignored) {
            // Closing the WebView or cancelling a request also closes its socket.
        } finally {
            clients.remove(socket);
        }
    }

    // Keep WebView's direct reader and the loopback fallback on exactly
    // the same packaged files. Proxy and download requests stay on HTTP.
    static String assetName(String path) {
        if (path == null || !path.startsWith("/") || path.startsWith("//") || path.contains("..")
                || path.contains("\\") || path.indexOf(0) >= 0 || path.startsWith("/api/")) return null;
        return "/".equals(path) ? "web/index.html" : "web" + path;
    }

    static String assetType(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "application/octet-stream"
                : MIME.getOrDefault(name.substring(dot).toLowerCase(Locale.ROOT), "application/octet-stream");
    }

    static String assetEncoding(String type) {
        return type.startsWith("text/") || "application/json".equals(type) ? "utf-8" : null;
    }

    private void serveAsset(OutputStream out, String pathname, boolean headOnly) throws IOException {
        String assetPath = assetName(pathname);
        if (assetPath == null) {
            sendJson(out, 403, "{\"error\":\"无效路径\"}");
            return;
        }
        InputStream assetStream;
        try {
            assetStream = assets.open(assetPath);
        } catch (IOException notFound) {
            sendJson(out, 404, "{\"error\":\"文件不存在\"}");
            return;
        }
        try (InputStream stream = assetStream) {
            String contentType = assetType(assetPath);
            String encoding = assetEncoding(contentType);
            if (encoding != null) contentType += "; charset=" + encoding;
            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 200 OK\r\n");
            head.append("Content-Type: ").append(contentType).append("\r\n");
            head.append("Transfer-Encoding: chunked\r\n");
            head.append("Cache-Control: no-cache\r\nETag: ").append(assetTag).append("\r\n");
            head.append("X-Content-Type-Options: nosniff\r\n");
            head.append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes(StandardCharsets.US_ASCII));
            if (!headOnly) writeChunked(stream, out, false);
            out.flush();
        }
    }

    private void handleProxy(InputStream in, OutputStream out, Map<String, String> reqHeaders) throws IOException {
        String targetUrl = reqHeaders.get("x-proxy-url");
        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            sendJson(out, 400, "{\"error\":\"缺少有效的目标 API 地址\"}");
            return;
        }
        String proxyMethod = reqHeaders.get("x-proxy-method");
        if (proxyMethod == null || proxyMethod.isEmpty()) proxyMethod = "POST";
        proxyMethod = proxyMethod.toUpperCase(Locale.ROOT);

        String id = reqHeaders.get("x-proxy-id");
        if (id == null || id.isEmpty()) id = UUID.randomUUID().toString();
        int length;
        try {
            length = requestLength(reqHeaders);
        } catch (IllegalArgumentException e) {
            sendJson(out, 400, "{\"error\":\"请求长度无效或超过 64 MiB\"}");
            return;
        }
        boolean responseStarted = false;
        HttpURLConnection conn = null;
        try {
            URL url = new URL(targetUrl);
            conn = (HttpURLConnection) url.openConnection();
            if (upstream.putIfAbsent(id, conn) != null) {
                sendJson(out, 409, "{\"error\":\"重复请求\"}");
                return;
            }
            if (!running) return;
            conn.setRequestMethod(proxyMethod);
            conn.setConnectTimeout(30_000);
            conn.setReadTimeout(180_000);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);

            for (Map.Entry<String, String> header : reqHeaders.entrySet()) {
                if (!header.getKey().startsWith("x-galgame-header-")) continue;
                String key = header.getKey().substring("x-galgame-header-".length());
                if (key.isEmpty() || "host".equals(key) || "content-length".equals(key)
                        || "connection".equals(key) || "transfer-encoding".equals(key)) continue;
                String value = URLDecoder.decode(header.getValue(), "UTF-8");
                if (value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
                    sendJson(out, 400, "{\"error\":\"无效的接口请求头\"}");
                    return;
                }
                conn.setRequestProperty(key, value);
            }
            // Let WebView serialize FormData once, including its generated boundary.
            if (reqHeaders.containsKey("content-type") && !reqHeaders.containsKey("x-galgame-header-content-type"))
                conn.setRequestProperty("Content-Type", reqHeaders.get("content-type"));

            if (length != 0 && !"GET".equals(proxyMethod) && !"HEAD".equals(proxyMethod)) {
                conn.setDoOutput(true);
                if (length > 0) conn.setFixedLengthStreamingMode(length);
                else conn.setChunkedStreamingMode(32768);
                try (OutputStream upOut = conn.getOutputStream()) {
                    transferRequest(in, upOut, length);
                }
            }

            int status = conn.getResponseCode();
            String statusMsg = conn.getResponseMessage();
            if (statusMsg == null || statusMsg.isEmpty()) statusMsg = "OK";
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) contentType = "application/octet-stream";

            InputStream upIn = status >= 400 ? conn.getErrorStream() : conn.getInputStream();

            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 ").append(status).append(' ').append(statusMsg).append("\r\n");
            head.append("Content-Type: ").append(contentType).append("\r\n");
            String mcpSession = conn.getHeaderField("Mcp-Session-Id");
            if (mcpSession != null && mcpSession.matches("[!-~]{1,1024}")) {
                head.append("Mcp-Session-Id: ").append(mcpSession).append("\r\n");
            }
            String retryAfter = conn.getHeaderField("Retry-After");
            if (retryAfter != null && retryAfter.matches("[ -~]{1,100}")) {
                head.append("Retry-After: ").append(retryAfter).append("\r\n");
            }
            head.append("Cache-Control: no-store\r\n");
            responseStarted = true;
            if (status == 204 || status == 304 || "HEAD".equals(proxyMethod)) {
                head.append("Connection: close\r\n\r\n");
                out.write(head.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();
                if (upIn != null) upIn.close();
                return;
            }
            head.append("Transfer-Encoding: chunked\r\n");
            head.append("Connection: close\r\n\r\n");
            out.write(head.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            if (upIn != null) {
                try (InputStream stream = upIn) {
                    writeChunked(stream, out, contentType.toLowerCase(Locale.ROOT).startsWith("text/event-stream"));
                }
            } else {
                out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            }
            out.flush();
        } catch (Exception e) {
            // A truncated stream must fail at the reader, never contain a second HTTP response.
            if (responseStarted) return;
            if (e instanceof SocketTimeoutException) sendJson(out, 504, "{\"error\":\"模型服务响应超时\"}");
            else if (e instanceof EOFException || e instanceof IllegalArgumentException)
                sendJson(out, 400, "{\"error\":\"请求体不完整或超过 64 MiB\"}");
            else sendJson(out, 502, "{\"error\":\"无法连接模型服务，请检查网络和接口地址\"}");
        } finally {
            if (conn != null) {
                upstream.remove(id, conn);
                conn.disconnect();
            }
        }
    }

    private static void writeChunked(InputStream stream, OutputStream out, boolean flushEachChunk) throws IOException {
        byte[] chunk = new byte[flushEachChunk ? 4096 : 32768 - 16];
        byte[] crlf = "\r\n".getBytes(StandardCharsets.US_ASCII);
        int read;
        while ((read = stream.read(chunk)) != -1) {
            if (read == 0) continue;
            out.write(Integer.toHexString(read).getBytes(StandardCharsets.US_ASCII));
            out.write(crlf);
            out.write(chunk, 0, read);
            out.write(crlf);
            if (flushEachChunk) out.flush();
        }
        out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
    }

    private static int requestLength(Map<String, String> headers) {
        String encoding = headers.get("transfer-encoding");
        if (encoding != null) {
            if ("chunked".equalsIgnoreCase(encoding) && !headers.containsKey("content-length")) return -1;
            throw new IllegalArgumentException();
        }
        String raw = headers.get("content-length");
        int size = raw == null ? 0 : Integer.parseInt(raw.trim());
        if (size < 0 || size > MAX_BODY) throw new IllegalArgumentException();
        return size;
    }

    // The body may contain a base64 reference image or a long audio sample.
    // Bound memory per connection even if the provider accepts large requests.
    private static void transferRequest(InputStream in, OutputStream out, int length) throws IOException {
        byte[] buffer = new byte[32768];
        int total = 0;
        while (true) {
            int remaining = length;
            if (length < 0) {
                String line = readLine(in);
                if (line == null) throw new EOFException();
                int semi = line.indexOf(';');
                remaining = Integer.parseInt((semi < 0 ? line : line.substring(0, semi)).trim(), 16);
                if (remaining == 0) return;
                if (remaining < 0 || remaining > MAX_BODY - total) throw new IllegalArgumentException();
            }
            total += remaining;
            while (remaining > 0) {
                int count = in.read(buffer, 0, Math.min(buffer.length, remaining));
                if (count < 0) throw new EOFException();
                out.write(buffer, 0, count);
                remaining -= count;
            }
            if (length >= 0) return;
            if (!"".equals(readLine(in))) throw new IllegalArgumentException();
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(128);
        int b;
        boolean any = false;
        while ((b = in.read()) != -1) {
            any = true;
            if (out.size() >= 65536) throw new IOException("请求头过长");
            if (b == '\n') break;
            if (b != '\r') out.write(b);
        }
        if (!any && out.size() == 0) return null;
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void sendJson(OutputStream out, int code, String json) throws IOException {
        byte[] data = json.getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + code + " OK\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.write(data);
        out.flush();
    }
}
