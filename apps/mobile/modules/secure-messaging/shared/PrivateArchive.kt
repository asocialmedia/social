package expo.modules.securemessaging

import com.wire.crypto.CoreCrypto
import java.io.ByteArrayOutputStream
import kotlinx.serialization.json.*

object PrivateArchive {
    private const val FORMAT = "asm-private-text-export-v1"
    private const val LIMIT = 8 * 1024 * 1024
    private const val MAILBOX = "asm-android-mailbox-v1"
    private val fields = setOf("format", "sequence", "sender", "id", "text")

    suspend fun recipient(client: CoreCrypto): String = client.transaction { ctx ->
        val data = ctx.getData()
        val base = if (data == null || data.isEmpty()) {
            buildJsonObject {
                put("format", MAILBOX)
                put("rooms", buildJsonObject {})
            }
        } else {
            Json.parseToJsonElement(data.decodeToString(throwOnInvalidSequence = true)).jsonObject
        }
        check(base.getValue("format").jsonPrimitive.content == MAILBOX)
        val existing = base["archiveKey"]?.jsonPrimitive?.content
        val secret = existing ?: NativeAge.newArchiveIdentity()
        if (existing == null) {
            val stored = JsonObject(base + ("archiveKey" to JsonPrimitive(secret))).toString().encodeToByteArray()
            check(stored.size <= LIMIT)
            ctx.setData(stored)
        }
        NativeAge.recipient(secret)
    }

    fun export(history: List<JsonElement>, recipient: String): ByteArray {
        check(history.size in 1..100000)
        val output = ByteArrayOutputStream()
        for (element in history.asReversed()) {
            val item = element.jsonObject
            val row = buildJsonObject {
                put("format", FORMAT)
                for (field in listOf("sequence", "sender", "id", "text")) put(field, item.getValue(field))
            }
            output.write(row.toString().encodeToByteArray())
            output.write(10)
            check(output.size() <= LIMIT)
        }
        return NativeAge.export(recipient, output.toByteArray())
    }

    suspend fun view(client: CoreCrypto, encrypted: ByteArray, before: Long = Long.MAX_VALUE): JsonObject {
        require(encrypted.size in 1..LIMIT + 65536)
        val secret = client.transaction { ctx ->
            val data = requireNotNull(ctx.getData()).decodeToString(throwOnInvalidSequence = true)
            val saved = Json.parseToJsonElement(data).jsonObject
            check(saved.getValue("format").jsonPrimitive.content == MAILBOX)
            saved.getValue("archiveKey").jsonPrimitive.content
        }
        val bytes = NativeAge.importArchive(secret, encrypted)
        val text = try {
            check(bytes.size in 1..LIMIT)
            bytes.decodeToString(throwOnInvalidSequence = true)
        } finally {
            bytes.fill(0)
        }
        var last = Long.MAX_VALUE
        val rows = mutableListOf<JsonElement>()
        var start = 0
        var count = 0
        while (start < text.length) {
            val end = text.indexOf('\n', start)
            require(end > start && end - start <= 110000 && ++count <= 100000)
            val row = Json.parseToJsonElement(text.substring(start, end)).jsonObject
            check(row.keys == fields && row.getValue("format").jsonPrimitive.content == FORMAT)
            val sequence = row.getValue("sequence").jsonPrimitive
            require(!sequence.isString && sequence.long in 1..9007199254740991L && sequence.long < last)
            for (key in listOf("sender","text","id")) {
                val field = row.getValue(key).jsonPrimitive
                val limit = if (key == "text") 16384 else 128
                require(field.isString && field.content.length in 1..limit)
            }
            last = sequence.long
            if (last < before && rows.size < 51) rows.add(row)
            start = end + 1
        }
        check(rows.isNotEmpty())
        return buildJsonObject {
            put("lines", JsonArray(rows.take(50)))
            put("more", rows.size > 50)
        }
    }
}
