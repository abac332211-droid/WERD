package __PACKAGE__;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "WirdSecureStorage")
public class WirdSecureStoragePlugin extends Plugin {
    private static final String KEY_ALIAS = "app.wird.adhkar.secure-storage.aes256.v1";
    private static final String FILE_NAME = "wird-secure-storage-v1.enc";
    private static final byte[] MAGIC = new byte[] { 0x57, 0x49, 0x52, 0x44, 0x01 };
    private static final byte[] AAD = "app.wird.adhkar|secure-storage|v1".getBytes(StandardCharsets.UTF_8);
    private static final int IV_LENGTH = 12;
    private static final int TAG_LENGTH_BITS = 128;
    private static final int MAX_PLAINTEXT_BYTES = 32 * 1024 * 1024;

    private AtomicFile getAtomicFile() {
        File file = new File(getContext().getFilesDir(), FILE_NAME);
        return new AtomicFile(file);
    }

    private boolean hasKeyAlias() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        return keyStore.containsAlias(KEY_ALIAS);
    }

    private void deleteKeyWhenNoStore() {
        try {
            AtomicFile file = getAtomicFile();
            File base = file.getBaseFile();
            File backup = new File(base.getPath() + ".bak");
            if (base.exists() || backup.exists()) return;
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
            // A leftover alias is safer than touching any uncertain user data.
        }
    }

    private SecretKey getOrCreateKey(boolean mayCreate) throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        if (!mayCreate || getAtomicFile().getBaseFile().exists()) {
            throw new IllegalStateException("The Android Keystore key is missing while encrypted user data still exists. Data was not replaced.");
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    private byte[] readPlaintext() throws Exception {
        AtomicFile file = getAtomicFile();
        File base = file.getBaseFile();
        File atomicBackup = new File(base.getPath() + ".bak");
        if (!base.exists() && !atomicBackup.exists()) {
            if (hasKeyAlias()) {
                throw new IllegalStateException("The Android Keystore key exists but the encrypted data file is missing. The vault was not reset.");
            }
            return null;
        }

        byte[] blob;
        try (FileInputStream input = file.openRead();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (output.size() + read > MAX_PLAINTEXT_BYTES + MAGIC.length + IV_LENGTH + 32) {
                    throw new IllegalStateException("Encrypted store exceeds the configured size limit.");
                }
                output.write(buffer, 0, read);
            }
            blob = output.toByteArray();
        }

        if (blob.length < MAGIC.length + IV_LENGTH + 16) {
            throw new IllegalStateException("Encrypted store is truncated.");
        }
        for (int i = 0; i < MAGIC.length; i++) {
            if (blob[i] != MAGIC[i]) throw new IllegalStateException("Encrypted store header is not recognized.");
        }

        SecretKey key = getOrCreateKey(false);
        byte[] iv = Arrays.copyOfRange(blob, MAGIC.length, MAGIC.length + IV_LENGTH);
        byte[] ciphertext = Arrays.copyOfRange(blob, MAGIC.length + IV_LENGTH, blob.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_LENGTH_BITS, iv));
        cipher.updateAAD(AAD);
        byte[] plaintext = cipher.doFinal(ciphertext);
        if (plaintext.length > MAX_PLAINTEXT_BYTES) {
            throw new IllegalStateException("Decrypted store exceeds the configured size limit.");
        }
        return plaintext;
    }

    private byte[] encrypt(String plaintext) throws Exception {
        byte[] plain = plaintext.getBytes(StandardCharsets.UTF_8);
        if (plain.length > MAX_PLAINTEXT_BYTES) {
            throw new IllegalArgumentException("Secure storage exceeds 32 MiB.");
        }
        SecretKey key = getOrCreateKey(true);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key);
        cipher.updateAAD(AAD);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length != IV_LENGTH) {
            throw new IllegalStateException("Android Keystore returned an invalid GCM IV.");
        }
        byte[] ciphertext = cipher.doFinal(plain);
        byte[] output = new byte[MAGIC.length + iv.length + ciphertext.length];
        System.arraycopy(MAGIC, 0, output, 0, MAGIC.length);
        System.arraycopy(iv, 0, output, MAGIC.length, iv.length);
        System.arraycopy(ciphertext, 0, output, MAGIC.length + iv.length, ciphertext.length);
        Arrays.fill(plain, (byte) 0);
        return output;
    }

    private String readDataOrNull() throws Exception {
        byte[] plaintext = readPlaintext();
        if (plaintext == null) return null;
        try {
            String text = new String(plaintext, StandardCharsets.UTF_8);
            Object parsed = new JSONTokener(text).nextValue();
            if (!(parsed instanceof JSONObject)) {
                throw new IllegalStateException("Secure storage root must be a JSON object.");
            }
            return text;
        } finally {
            Arrays.fill(plaintext, (byte) 0);
        }
    }

    @PluginMethod
    public void getAll(PluginCall call) {
        try {
            String data = readDataOrNull();
            JSObject result = new JSObject();
            result.put("data", data);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذر فتح مخزن Android المشفر؛ لم تُستبدل البيانات.", error);
        }
    }

    @PluginMethod
    public void saveAll(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("محتوى مخزن البيانات مطلوب.");
            return;
        }

        byte[] encrypted = null;
        AtomicFile file = getAtomicFile();
        FileOutputStream output = null;
        try {
            if (data.getBytes(StandardCharsets.UTF_8).length > MAX_PLAINTEXT_BYTES) {
                throw new IllegalArgumentException("Secure storage exceeds 32 MiB.");
            }
            Object parsed = new JSONTokener(data).nextValue();
            if (!(parsed instanceof JSONObject)) {
                throw new IllegalArgumentException("Secure storage root must be a JSON object.");
            }
            encrypted = encrypt(data);
            output = file.startWrite();
            output.write(encrypted);
            file.finishWrite(output);
            output = null;

            String readBack = readDataOrNull();
            if (!data.equals(readBack)) {
                throw new IllegalStateException("Encrypted store read-back did not match the requested data.");
            }
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("data", readBack);
            call.resolve(result);
        } catch (Exception error) {
            if (output != null) file.failWrite(output);
            deleteKeyWhenNoStore();
            call.reject("تعذر حفظ مخزن Android المشفر والتحقق منه.", error);
        } finally {
            if (encrypted != null) Arrays.fill(encrypted, (byte) 0);
        }
    }
}
