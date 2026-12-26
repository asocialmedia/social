package expo.modules.securemessaging

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.DocumentsContract
import java.io.ByteArrayOutputStream
import kotlinx.serialization.json.*

class TransferFiles(context: Context) {
    private val resolver = context.contentResolver
    private val parts = EncryptedParts(context.cacheDir)

    private fun thumbnail(bytes: ByteArray): ByteArray? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        if (options.outMimeType !in listOf("image/png", "image/jpeg", "image/webp")) return null
        if (options.outWidth !in 1..16384 || options.outHeight !in 1..16384) return null
        options.inJustDecodeBounds = false
        options.inSampleSize = 1
        while (maxOf(options.outWidth, options.outHeight) > 512 * options.inSampleSize) {
            options.inSampleSize *= 2
        }
        val image = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
        try {
            if (maxOf(image.width, image.height) > 512) return null
            val out = ByteArrayOutputStream()
            if (!image.compress(Bitmap.CompressFormat.JPEG, 82, out)) return null
            return out.toByteArray().takeIf { it.size in 1..1024 * 1024 }
        } finally {
            image.recycle()
        }
    }

    private fun read(uri: Uri, limit: Int): ByteArray {
        require(uri.scheme == "content")
        return requireNotNull(resolver.openInputStream(uri)).use { source ->
            val output = ByteArrayOutputStream()
            val chunk = ByteArray(65536)
            while (true) {
                val count = source.read(chunk)
                if (count < 0) break
                require(count > 0 && output.size() + count <= limit)
                output.write(chunk, 0, count)
            }
            output.toByteArray()
        }
    }

    fun archive(uri: String) = read(Uri.parse(uri), 8 * 1024 * 1024 + 65536)

    fun saveArchive(directory: String, ciphertext: String) {
        save(Uri.parse(directory), "private-history.age", java.util.Base64.getDecoder().decode(ciphertext))
    }

    private fun prepare(uri: Uri): String {
        val bytes = read(uri, EncryptedParts.MAX)
        try {
            val attachment = NativeAge.prepare(bytes, thumbnail(bytes))
            return buildJsonObject {
                put("handle", parts.store(attachment))
                put("descriptor", attachment.descriptor)
                put("sizes", buildJsonObject {
                    put("file", attachment.file.size)
                    put("thumbnail", attachment.thumbnail?.size ?: 0)
                })
            }.toString()
        } finally {
            bytes.fill(0)
        }
    }

    private fun save(directory: Uri, name: String, bytes: ByteArray) {
        require(directory.scheme == "content" && DocumentsContract.isTreeUri(directory))
        val parent = DocumentsContract.buildDocumentUriUsingTree(directory, DocumentsContract.getTreeDocumentId(directory))
        val safe = name.replace(Regex("[^a-zA-Z0-9._ -]"), "_").trim(' ', '.').take(120).ifEmpty { "attachment" }
        val document = requireNotNull(DocumentsContract.createDocument(resolver, parent, "application/octet-stream", safe))
        try {
            requireNotNull(resolver.openOutputStream(document, "w")).use { it.write(bytes) }
        } catch (error: Exception) {
            DocumentsContract.deleteDocument(resolver, document)
            throw error
        }
    }

    @Synchronized
    fun execute(input: String): String {
        val command = Json.parseToJsonElement(input).jsonObject
        fun field(name: String) = command.getValue(name).jsonPrimitive.content
        val op = field("op")
        if (op == "prepare") return prepare(Uri.parse(field("uri")))
        if (op == "create") return JsonPrimitive(parts.create()).toString()
        val handle = field("handle")
        when (op) {
            "remove" -> parts.remove(handle)
            "read" -> return JsonPrimitive(parts.read(handle, field("part"), field("index").toInt())).toString()
            "append" -> parts.append(handle, field("index").toInt(), field("length").toInt(), field("data"))
            "save" -> {
                val bytes = parts.open(handle, field("descriptor"), field("part"))
                try {
                    save(Uri.parse(field("directory")), field("name"), bytes)
                } finally {
                    bytes.fill(0)
                }
            }
            else -> error("Unknown transfer command")
        }
        return "true"
    }
}
