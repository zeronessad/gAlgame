package com.galgame.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** System-managed key, one purpose. The WebView only stores IV + authenticated ciphertext. */
final class CredentialVault {
    private static final String ALIAS = "galgame.connection.v1";
    private static final String STORE = "AndroidKeyStore";
    private static final int NONCE = 12;
    private CredentialVault() {}

    private static synchronized SecretKey loadKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new IllegalStateException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return generator.generateKey();
    }

    static String transform(String action, String value) {
        if (value == null || value.isEmpty() || value.length() > 1048576) return null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            if ("seal".equals(action)) {
                cipher.init(Cipher.ENCRYPT_MODE, loadKey(true));
                byte[] iv = cipher.getIV();
                if (iv.length != NONCE) return null;
                byte[] out = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                byte[] result = Arrays.copyOf(iv, NONCE + out.length);
                System.arraycopy(out, 0, result, NONCE, out.length);
                return Base64.encodeToString(result, Base64.NO_WRAP);
            }
            if ("open".equals(action)) {
                byte[] data = Base64.decode(value, Base64.NO_WRAP);
                if (data.length <= NONCE + 16) return null;
                cipher.init(Cipher.DECRYPT_MODE, loadKey(false), new GCMParameterSpec(128, data, 0, NONCE));
                return new String(cipher.doFinal(data, NONCE, data.length - NONCE), StandardCharsets.UTF_8);
            }
        } catch (Exception ignored) { /* Preserve the old settings on failure. */ }
        return null;
    }
}
