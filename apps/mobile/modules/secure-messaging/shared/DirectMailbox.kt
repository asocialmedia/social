package expo.modules.securemessaging

import com.wire.crypto.CoreCrypto
import com.wire.crypto.CoreCryptoContext
import kotlinx.serialization.json.*
import java.text.Normalizer

private fun JsonObject.text(name: String): String {
    val field = getValue(name).jsonPrimitive
    require(field.isString)
    return field.content
}

private fun JsonObject.number(name: String): Long {
    val field = getValue(name).jsonPrimitive
    require(!field.isString && field.long in 0..9007199254740991L)
    return field.long
}

private fun decodeObject(input: String) = Json.parseToJsonElement(input).jsonObject

// CoreCrypto stores the local copy and outgoing batch with the corresponding
// ratchet changes. No transport operation runs inside the transaction.
class DirectMailbox(private val client: CoreCrypto, private val room: String, private val den: DenSession? = null) {
    private fun session(input: JsonObject) = DirectSession(client, room, input.text("fingerprint"))

    private fun line(payload: JsonObject, sequence: Long): JsonObject = buildJsonObject {
        require(payload.text("format") == (if (den == null) "asm-direct-text-v1" else "asm-den-text-v1"))
        require(payload.text("text").length in 1..16384)
        put("sequence", sequence)
        put("id", payload.text("id"))
        put("sender", payload.text("sender"))
        put("senderDevice", payload.text("senderDevice"))
        put("text", payload.text("text"))
        put("hasAttachment", "attachment" in payload)
        payload["attachment"]?.jsonObject?.let {
            require(it.keys == setOf("name","descriptor","sizes"))
            require(it.text("name").length in 1..255 && it.text("descriptor").length in 1..4096)
            val sizes = it.getValue("sizes").jsonObject
            require(sizes.keys == setOf("file","thumbnail"))
            require(sizes.number("file") in 1L..33619968L && sizes.number("thumbnail") <= 1114112L)
            put("attachment", it)
        }
    }

    private suspend fun encrypt(ctx: CoreCryptoContext, input: JsonObject): JsonObject {
        val payload = input.getValue("payload").jsonObject
        val packets = den?.encrypt(ctx, payload) ?: run {
            val targets = input.getValue("targets").jsonArray.map { it.jsonObject }
            require(targets.size in 1..31 && targets.distinctBy { it.text("fingerprint") }.size == targets.size)
            val bytes = payload.toString().encodeToByteArray()
            targets.map { target ->
                val prekey = target["prekey"]?.jsonPrimitive?.content?.hexToByteArray()
                val ciphertext = session(target).send(ctx, bytes, prekey)
                buildJsonObject {
                    put("recipient", target.text("recipient"))
                    put("device", target.text("device"))
                    put("ciphertext", ciphertext.toHexString())
                }
            }
        }
        val expected = input.number("expected")
        val batch = buildJsonObject {
            put("op", "append")
            put("id", payload.text("id"))
            put("expected", expected)
            put("packets", JsonArray(packets))
            payload["attachment"]?.jsonObject?.let { put("files", it.getValue("sizes")) }
        }
        require(batch.toString().length <= 745000)
        return buildJsonObject {
            put("batch", batch)
            put("copy", line(payload, expected + 1))
        }
    }

    suspend fun execute(command: String): String = client.transaction { ctx ->
        require(room.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        val request = decodeObject(command)
        den?.validate(ctx)
        val data = ctx.getData()
        val base = if (data == null || data.isEmpty()) {
            null
        } else {
            val stored = decodeObject(data.decodeToString(throwOnInvalidSequence = true))
            check(stored.text("format") == "asm-android-mailbox-v1")
            stored
        }
        val all = base?.getValue("rooms")?.jsonObject.orEmpty()
        val current = all[room]?.jsonObject
        val history = current?.get("lines")?.jsonArray.orEmpty()
        val last = history.lastOrNull()?.jsonObject?.number("sequence") ?: 0L
        val pending = current?.get("pending")?.jsonObject
        var next = pending
        var incoming: JsonObject? = null
        when (request.text("op")) {
            "export" -> {
                val bytes = PrivateArchive.export(history, request.text("recipient"))
                return@transaction java.util.Base64.getEncoder().encodeToString(bytes)
            }
            "established" -> return@transaction session(request).established(ctx).toString()
            "history" -> {
                val before = if ("before" in request) request.number("before") else Long.MAX_VALUE
                require(before > 0)
                val page = history.asReversed().asSequence()
                    .dropWhile { it.jsonObject.number("sequence") >= before }
                    .take(51).toList()
                return@transaction buildJsonObject {
                    put("lines", JsonArray(page.take(50).asReversed()))
                    put("more", page.size > 50)
                }.toString()
            }
            "read" -> return@transaction buildJsonObject {
                put("lines", JsonArray(history.takeLast(50)))
                pending?.let { put("batch", it.getValue("batch")) }
            }.toString()
            "search" -> {
                val tokens = request.getValue("tokens").jsonArray.map { it.jsonPrimitive.content }
                require(tokens.size in 1..128 && tokens.sumOf { it.length } <= 512)
                val before = if ("before" in request) request.number("before") else Long.MAX_VALUE
                val marks = Regex("\\p{M}")
                val matches = history.asReversed().asSequence().filter { entry ->
                    val line = entry.jsonObject
                    if (line.number("sequence") >= before) return@filter false
                    val filename = line["attachment"]?.jsonObject?.text("name").orEmpty()
                    val text = Normalizer.normalize(line.text("text") + " " + filename, Normalizer.Form.NFD)
                        .replace(marks, "").lowercase()
                    tokens.all { text.contains(it) }
                }.take(51).toList()
                return@transaction buildJsonObject {
                    put("lines", JsonArray(matches.take(50)))
                    put("more", matches.size > 50)
                }.toString()
            }
            "stage" -> {
                check(pending == null && request.number("expected") >= last)
                next = encrypt(ctx, request)
            }
            "confirm", "reject" -> {
                val copy = requireNotNull(pending).getValue("copy").jsonObject
                check(request.text("id") == copy.text("id"))
                if (request.text("op") == "confirm") {
                    check(request.number("sequence") == copy.number("sequence"))
                    incoming = copy
                }
                next = null
            }
            "receive" -> {
                val item = request.getValue("item").jsonObject
                check(pending == null && item.number("seq") > last)
                val payload = den?.receive(ctx, item) ?: run {
                    val plaintext = session(request).receive(ctx, item.text("ciphertext").hexToByteArray())
                    decodeObject(plaintext.decodeToString(throwOnInvalidSequence = true))
                }
                for (key in listOf("id", "sender", "senderDevice")) check(payload.text(key) == item.text(key))
                incoming = line(payload, item.number("seq"))
            }
            else -> error("Unknown mailbox operation")
        }
        val updated = buildJsonObject {
            put("lines", JsonArray(if (incoming != null) history + incoming else history))
            next?.let { put("pending", it) }
        }
        val stored = buildJsonObject {
            put("format", "asm-android-mailbox-v1")
            base?.get("archiveKey")?.let { put("archiveKey", it) }
            put("rooms", JsonObject(all + (room to updated)))
        }.toString().encodeToByteArray()
        check(stored.size <= 8 * 1024 * 1024)
        ctx.setData(stored)
        "true"
    }
}
