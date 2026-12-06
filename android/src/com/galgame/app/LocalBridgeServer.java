package com.galgame.app;

import android.content.res.AssetManager;

import org.json.JSONObject;

import java.io.BufferedInputStream;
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
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class LocalBridgeServer {
    private static final int MAX_BODY = 64 * 1024 * 1024;
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put(".html", "text/html; charset=utf-8");
        MIME.put(".js", "text/javascript; charset=utf-8");
        MIME.put(".mjs", "text/javascript; charset=utf-8");
        MIME.put(".css", "text/css; charset=utf-8");
        MIME.put(".json", "application/json; charset=utf-8");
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

    private final AssetManager assets;
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private volatile boolean running;
    private int port;

    public LocalBridgeServer(AssetManager assets) {
        this.assets = assets;
    }

    private static final int PREFERRED_PORT = 17321;

    public int start() throws IOException {
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        IOException lastErr = null;
        for (int candidate = PREFERRED_PORT; candidate < PREFERRED_PORT + 16; candidate++) {
            ServerSocket sock = new ServerSocket();
            try {
                sock.setReuseAddress(true);
                sock.bind(new InetSocketAddress(loopback, candidate), 64);
                serverSocket = sock;
                break;
            } catch (IOException e) {
                lastErr = e;
                try { sock.close(); } catch (IOException ignored) {}
            }
        }
        if (serverSocket == null) {
            serverSocket = new ServerSocket(0, 64, loopback);
        }
        port = serverSocket.getLocalPort();
        running = true;
        pool = Executors.newCachedThreadPool();
        pool.execute(() -> {
            while (running) {
                try {
                    Socket socket = serverSocket.accept();
                    pool.execute(() -> handleClient(socket));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        });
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
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(180_000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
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

            if ("/api/android-proxy".equals(pathname)) {
                if (!"POST".equals(method)) {
                    sendJson(out, 405, "{\"error\":\"需要 POST 请求\"}");
                    return;
                }
                handleProxy(in, out, headers);
                return;
            }

            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendJson(out, 405, "{\"error\":\"不支持的方法\"}");
                return;
            }

            serveAsset(out, pathname, "HEAD".equals(method));
        } catch (Exception ignored) {
        }
    }

    private void serveAsset(OutputStream out, String pathname, boolean headOnly) throws IOException {
        if (pathname.contains("..") || pathname.contains("\\")) {
            sendJson(out, 403, "{\"error\":\"无效路径\"}");
            return;
        }
        String rel = "/".equals(pathname) ? "index.html" : (pathname.startsWith("/") ? pathname.substring(1) : pathname);
        String assetPath = "web/" + rel;
        InputStream assetStream;
        try {
            assetStream = assets.open(assetPath, AssetManager.ACCESS_STREAMING);
        } catch (IOException notFound) {
            sendJson(out, 404, "{\"error\":\"文件不存在\"}");
            return;
        }
        try (InputStream stream = assetStream) {
            String contentType = "application/octet-stream";
            int dot = rel.lastIndexOf('.');
            if (dot >= 0) {
                String ext = rel.substring(dot).toLowerCase(Locale.ROOT);
                String mapped = MIME.get(ext);
                if (mapped != null) contentType = mapped;
            }

            StringBuilder head = new StringBuilder();
            head.append("HTTP/1.1 200 OK\r\n");
            head.append("Content-Type: ").append(contentType).append("\r\n");
            head.append("Transfer-Encoding: chunked\r\n");
            head.append("Cache-Control: no-cache\r\n");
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

        byte[] reqBody = readRequestBody(in, reqHeaders);

        HttpURLConnection conn = null;
        try {
            URL url = new URL(targetUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(proxyMethod);
            conn.setConnectTimeout(30_000);
            conn.setReadTimeout(180_000);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);

            String headersJson = reqHeaders.get("x-proxy-headers");
            if (headersJson != null && !headersJson.isEmpty()) {
                try {
                    JSONObject obj = new JSONObject(headersJson);
                    Iterator<String> keys = obj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String lk = key.toLowerCase(Locale.ROOT);
                        if ("host".equals(lk) || "content-length".equals(lk) || "connection".equals(lk)) continue;
                        String val = obj.optString(key, "");
                        if (!val.isEmpty()) conn.setRequestProperty(key, val);
                    }
                } catch (Exception ignored) {}
            }

            if (reqBody.length > 0 && !"GET".equals(proxyMethod) && !"HEAD".equals(proxyMethod)) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(reqBody.length);
                try (OutputStream upOut = conn.getOutputStream()) {
                    upOut.write(reqBody);
                    upOut.flush();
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
            head.append("Cache-Control: no-store\r\n");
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
                    writeChunked(stream, out, true);
                }
            } else {
                out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            }
            out.flush();
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            sendJson(out, 502, "{\"error\":" + JSONObject.quote("网络请求失败：" + msg) + "}");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void writeChunked(InputStream stream, OutputStream out, boolean flushEachChunk) throws IOException {
        byte[] chunk = new byte[flushEachChunk ? 4096 : 16384];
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

    private static byte[] readRequestBody(InputStream in, Map<String, String> headers) throws IOException {
        String te = headers.get("transfer-encoding");
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            while (true) {
                String sizeLine = readLine(in);
                if (sizeLine == null) break;
                int semi = sizeLine.indexOf(';');
                if (semi >= 0) sizeLine = sizeLine.substring(0, semi);
                int chunkSize = Integer.parseInt(sizeLine.trim(), 16);
                if (chunkSize == 0) {
                    readLine(in);
                    break;
                }
                if (out.size() + chunkSize > MAX_BODY) throw new IOException("请求过大");
                byte[] buf = new byte[chunkSize];
                int off = 0;
                while (off < chunkSize) {
                    int n = in.read(buf, off, chunkSize - off);
                    if (n < 0) break;
                    off += n;
                }
                out.write(buf, 0, off);
                readLine(in);
            }
            return out.toByteArray();
        }

        String cl = headers.get("content-length");
        if (cl == null) return new byte[0];
        int len = Integer.parseInt(cl.trim());
        if (len <= 0) return new byte[0];
        if (len > MAX_BODY) throw new IOException("请求过大");
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(buf, off, len - off);
            if (n < 0) break;
            off += n;
        }
        return buf;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(128);
        int b;
        boolean any = false;
        while ((b = in.read()) != -1) {
            any = true;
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
