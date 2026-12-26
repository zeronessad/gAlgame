package com.galgame.app;

import java.io.BufferedReader;
import java.io.EOFException;
import java.io.FileNotFoundException;
import java.io.InputStreamReader;
import java.net.BindException;
import java.net.Socket;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

// Test-only host for the exact relay compiled into the APK. No android.* stubs.
public final class BridgeProbe {
    private static LocalBridgeServer bridge(ZipFile apk) {
        return new LocalBridgeServer(name -> {
            ZipEntry file = apk.getEntry("assets/" + name);
            if (file == null) throw new FileNotFoundException();
            return apk.getInputStream(file);
        }, (token, length, input) -> {
            if (!"qa-download".equals(token) || length != 1048576) return false;
            byte[] chunk = new byte[8192];
            while (length > 0) {
                int read = input.read(chunk, 0, (int)Math.min(length, chunk.length));
                if (read < 0) throw new EOFException();
                for (int i = 0; i < read; i++) if (chunk[i] != 7) return false;
                length -= read;
            }
            return true;
        }, apk.getName());
    }

    public static void main(String[] args) throws Exception {
        try (ZipFile apk = new ZipFile(args[0])) {
            if (!"web/index.html".equals(LocalBridgeServer.assetName("/"))
                    || LocalBridgeServer.assetName("/api/android-proxy") != null
                    || LocalBridgeServer.assetName("/api/android-download") != null
                    || LocalBridgeServer.assetName("/../config") != null) {
                throw new AssertionError("APK path mapping");
            }
            apk.stream().map(ZipEntry::getName)
                .filter(name -> name.startsWith("assets/web/") && !name.endsWith("/"))
                .forEach(name -> {
                    String asset = LocalBridgeServer.assetName(name.substring("assets/web".length()));
                    if (!name.equals("assets/" + asset)) throw new AssertionError(name);
                    String type = LocalBridgeServer.assetType(asset);
                    if (asset.endsWith(".js") && !"text/javascript".equals(type)
                            || asset.endsWith(".css") && !"text/css".equals(type)
                            || asset.endsWith(".json") && !"application/json".equals(type)
                            || asset.endsWith(".woff2") && !"font/woff2".equals(type)) {
                        throw new AssertionError(type + " for " + asset);
                    }
                });
            LocalBridgeServer server = bridge(apk);
            int port = server.start(0);
            try {
                LocalBridgeServer second = bridge(apk);
                try {
                    second.start(port);
                    throw new AssertionError("Port conflict changed the storage origin");
                } catch (BindException expected) {
                    // Must not move the library.
                } finally {
                    second.stop();
                }
                System.out.println(port);
                BufferedReader commands = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
                String command;
                while ((command = commands.readLine()) != null) server.cancelProxy(command);
                try (Socket idle = new Socket("127.0.0.1", port)) {
                    idle.setSoTimeout(2000);
                    server.stop();
                    if (idle.getInputStream().read() != -1) throw new AssertionError("Lingering socket");
                } catch (java.net.SocketException closed) {
                    // Closing the listener can also reset a queued connection.
                }
            } finally {
                server.stop();
            }
            LocalBridgeServer next = bridge(apk);
            try {
                if (next.start(port) != port) throw new AssertionError("Rebind failed");
            } finally {
                next.stop();
            }
        }
    }
}
