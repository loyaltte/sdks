package com.loyaltte.sdk.internal

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The install secret and the session are encrypted with an AES-256-GCM key that lives in the Android Keystore
 * (hardware-backed where the phone has it, never exportable), then stored in the SDK's private no-backup file.
 * The key name is bound into every value, so values can't be swapped between keys.
 *
 * If the Keystore is unusable (rare, broken OEM builds), values are kept in memory only: nothing secret is ever
 * written to disk in plain text. The cost is a fresh sign-in after a restart.
 */
internal class KeystoreSecretStore(
    private val delegate: KeyValueStore,
    private val log: Log,
    private val alias: String = "loyaltte_sdk_secrets_v1",
) : SecretStore {
    private val memory = MemorySecretStore()

    @Volatile private var usable = true

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    @Synchronized override fun put(key: String, value: String?) {
        memory.put(key, value)
        if (value == null) {
            delegate.put("s.$key", null)
            return
        }
        if (!usable) return
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD(key.toByteArray())
            val ct = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            delegate.put("s.$key", Base64.encodeToString(cipher.iv + ct, Base64.NO_WRAP))
        } catch (e: Exception) {
            delegate.put("s.$key", null)
            log.w { "keystore unavailable (${e.javaClass.simpleName}); keeping secrets in memory only" }
        }
    }

    @Synchronized override fun get(key: String): String? {
        memory.get(key)?.let { return it }
        val stored = delegate.get("s.$key") ?: return null
        if (!usable) return null
        return try {
            val raw = Base64.decode(stored, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
            cipher.updateAAD(key.toByteArray())
            String(cipher.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8).also { memory.put(key, it) }
        } catch (e: javax.crypto.AEADBadTagException) {
            drop(key)
            null
        } catch (e: android.security.keystore.KeyPermanentlyInvalidatedException) {
            drop(key)
            null
        } catch (e: Exception) {
            log.w { "keystore read failed (${e.javaClass.simpleName}); will retry" } // transient: keep the value
            null
        }
    }

    private fun drop(key: String): Unit {
        run {
            // The key is gone (restore to a new phone, keystore reset): the value is useless; the SDK recovers by
            // making a new install and signing in again.
            delegate.put("s.$key", null)
            log.w { "a stored secret could not be decrypted and was dropped" }
        }
    }
}
