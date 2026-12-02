package com.jevon.personalos.cloud

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import com.google.gson.JsonObject
import com.google.gson.JsonParseException
import com.google.gson.JsonParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class KeystoreCloudStorage(context: Context) : CloudSessionStorage {
    private val keyAlias = "${context.packageName}.cloud-session.v1"
    private val file = AtomicFile(File(context.noBackupFilesDir, "poros-cloud-session"))

    override suspend fun read(): StoredCloudSession = storageAccess {
        val encrypted = try {
            file.readFully()
        } catch (error: FileNotFoundException) {
            if (file.baseFile.exists()) throw error
            return@storageAccess StoredCloudSession()
        }
        val keys = keyStore()
        val key = keys.getKey(keyAlias, null) as? SecretKey ?: return@storageAccess discard(keys)
        try {
            require(encrypted.size in (1 + IV_SIZE + TAG_SIZE)..16_384 && encrypted[0] == VERSION)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            val iv = GCMParameterSpec(TAG_SIZE * 8, encrypted, 1, IV_SIZE)
            cipher.init(Cipher.DECRYPT_MODE, key, iv)
            cipher.updateAAD(byteArrayOf(VERSION))
            val plaintext = cipher.doFinal(encrypted, 1 + IV_SIZE, encrypted.size - 1 - IV_SIZE)
            try {
                decode(plaintext.toString(Charsets.UTF_8))
            } finally {
                plaintext.fill(0)
            }
        } catch (_: AEADBadTagException) {
            discard(keys)
        } catch (_: KeyPermanentlyInvalidatedException) {
            discard(keys)
        } catch (_: IllegalArgumentException) {
            discard(keys)
        } catch (_: IllegalStateException) {
            discard(keys)
        } catch (_: JsonParseException) {
            discard(keys)
        }
    }

    override suspend fun write(state: StoredCloudSession) = storageAccess {
        val key = keyStore().getKey(keyAlias, null) as? SecretKey ?: generateKey()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        check(cipher.iv.size == IV_SIZE)
        cipher.updateAAD(byteArrayOf(VERSION))
        val plaintext = encode(state).toByteArray(Charsets.UTF_8)
        val encrypted = try {
            byteArrayOf(VERSION) + cipher.iv + cipher.doFinal(plaintext)
        } finally {
            plaintext.fill(0)
        }
        val stream = file.startWrite()
        try {
            stream.write(encrypted)
            stream.fd.sync()
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
        // AtomicFile reports some commit failures only to the system log.
        check(file.readFully().contentEquals(encrypted))
    }

    private fun discard(keys: KeyStore): StoredCloudSession {
        keys.deleteEntry(keyAlias)
        file.delete()
        return StoredCloudSession(requiresSignIn = true)
    }

    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun generateKey(): SecretKey = KeyGenerator
        .getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        .apply {
            init(
                KeyGenParameterSpec.Builder(
                    keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
        }
        .generateKey()

    private fun encode(state: StoredCloudSession) = JsonObject().apply {
        state.lastConnection?.let {
            add("connection", JsonObject().apply {
                addProperty("origin", it.origin)
                addProperty("userId", it.userId)
                addProperty("email", it.email)
                addProperty("deviceId", it.deviceId)
                addProperty("deviceName", it.deviceName)
            })
        }
        state.refreshToken?.let { addProperty("refreshToken", it) }
        addProperty("requiresSignIn", state.requiresSignIn)
    }.toString()

    private fun decode(value: String): StoredCloudSession {
        val json = JsonParser.parseString(value).asJsonObject
        val connection = json.getAsJsonObject("connection")?.let {
            CloudConnection(
                it.text("origin"),
                canonicalId(it.text("userId")),
                it.text("email"),
                canonicalId(it.text("deviceId")),
                it.text("deviceName"),
            )
        }
        val refresh = json.get("refreshToken")?.let { json.text("refreshToken") }
        val requiresSignIn = json.boolean("requiresSignIn")
        require(refresh == null || (!requiresSignIn && connection != null &&
            refresh.matches(Regex("[A-Za-z0-9_-]{43}"))))
        return StoredCloudSession(connection, refresh, requiresSignIn)
    }

    private suspend fun <T> storageAccess(action: () -> T): T = withContext(Dispatchers.IO) {
        try {
            action()
        } catch (_: Exception) {
            throw CloudFailure(CloudProblem.STORAGE)
        }
    }

    private companion object {
        const val VERSION: Byte = 1
        const val IV_SIZE = 12
        const val TAG_SIZE = 16
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
