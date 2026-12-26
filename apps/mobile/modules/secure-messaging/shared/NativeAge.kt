package expo.modules.securemessaging

import java.security.MessageDigest
import java.util.Base64
import kotlinx.serialization.json.*

object NativeAge {
    init {
        System.loadLibrary("asm_mobile_files")
    }

    @JvmStatic
    private external fun transform(op: Int, key: ByteArray, input: ByteArray): ByteArray

    private const val MAX_FILE = 32 * 1024 * 1024
    private const val MAX_PREVIEW = 1024 * 1024
    private const val FORMAT = "asm-attachment-age-v1"

    fun newArchiveIdentity() = transform(0, byteArrayOf(), byteArrayOf()).decodeToString().also { check(it.isNotEmpty()) }

    private fun withKey(op: Int, key: String, bytes: ByteArray): ByteArray {
        val encoded = key.encodeToByteArray()
        try {
            return transform(op, encoded, bytes).also { check(it.isNotEmpty()) }
        } finally {
            encoded.fill(0)
            bytes.fill(0)
        }
    }

    fun recipient(secret: String) = withKey(3, secret, byteArrayOf()).decodeToString()
    fun export(recipient: String, bytes: ByteArray) = withKey(4, recipient, bytes)
    fun importArchive(secret: String, bytes: ByteArray) = withKey(2, secret, bytes)

    private fun hash(bytes: ByteArray): String =
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes))

    data class Attachment(val descriptor: String, val file: ByteArray, val thumbnail: ByteArray?)

    private fun seal(bytes: ByteArray): Pair<ByteArray, JsonObject> {
        val key = transform(0, byteArrayOf(), byteArrayOf())
        try {
            check(key.isNotEmpty())
            val ciphertext = transform(1, key, bytes)
            check(ciphertext.size in 1..bytes.size + 65536)
            return ciphertext to buildJsonObject {
                put("identity", key.decodeToString())
                put("hash", hash(ciphertext))
            }
        } finally {
            key.fill(0)
        }
    }

    fun prepare(file: ByteArray, thumbnail: ByteArray?): Attachment {
        require(file.size in 1..MAX_FILE)
        require(thumbnail == null || thumbnail.size in 1..MAX_PREVIEW)
        val original = seal(file)
        val preview = thumbnail?.let { seal(it) }
        val descriptor = buildJsonObject {
            put("format", FORMAT)
            put("file", original.second)
            put("thumbnail", preview?.second ?: JsonNull)
        }
        return Attachment(descriptor.toString(), original.first, preview?.first)
    }

    fun open(descriptor: String, part: String, encrypted: ByteArray): ByteArray {
        val limit = when (part) {
            "file" -> MAX_FILE
            "thumbnail" -> MAX_PREVIEW
            else -> error("Unknown part")
        }
        require(encrypted.size in 1..limit + 65536 && descriptor.length in 1..4096)
        val info = Json.parseToJsonElement(descriptor).jsonObject
        require(info.getValue("format").jsonPrimitive.content == FORMAT)
        val entry = info.getValue(part).jsonObject
        require(entry.getValue("hash").jsonPrimitive.content == hash(encrypted))
        val key = entry.getValue("identity").jsonPrimitive.content.encodeToByteArray()
        try {
            val bytes = transform(2, key, encrypted)
            check(bytes.size in 1..limit)
            return bytes
        } finally {
            key.fill(0)
        }
    }
}
