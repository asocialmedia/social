package expo.modules.securemessaging

import java.io.File
import java.io.RandomAccessFile
import java.util.Base64
import java.util.UUID

class EncryptedParts(cache: File) {
    companion object {
        const val CHUNK = 512 * 1024
        const val MAX = 32 * 1024 * 1024
    }

    private val directory = File(cache, "asm-private-files").apply { mkdirs() }

    private fun part(handle: String, name: String): File {
        require(UUID.fromString(handle).toString() == handle)
        require(name == "file" || name == "thumbnail")
        return File(directory, "$handle.$name")
    }

    fun create(): String {
        val cutoff = System.currentTimeMillis() - 60 * 60 * 1000
        directory.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.delete() }
        val handle = UUID.randomUUID().toString()
        check(part(handle, "file").createNewFile())
        return handle
    }

    fun store(attachment: NativeAge.Attachment): String {
        val handle = create()
        try {
            part(handle, "file").writeBytes(attachment.file)
            attachment.thumbnail?.let { part(handle, "thumbnail").writeBytes(it) }
            return handle
        } catch (error: Exception) {
            remove(handle)
            throw error
        }
    }

    fun read(handle: String, name: String, index: Int): String {
        require(index in 0..64)
        return RandomAccessFile(part(handle, name), "r").use {
            val offset = index.toLong() * CHUNK
            require(offset < it.length())
            val bytes = ByteArray(minOf(CHUNK.toLong(), it.length() - offset).toInt())
            it.seek(offset)
            it.readFully(bytes)
            Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }
    }

    fun append(handle: String, index: Int, length: Int, data: String) {
        require(index in 0..64 && length in 1..MAX + 65536 && data.length in 1..699051)
        val target = part(handle, "file")
        require(target.isFile && target.length() == index.toLong() * CHUNK)
        val bytes = Base64.getUrlDecoder().decode(data)
        require(bytes.isNotEmpty() && bytes.size == minOf(CHUNK, length - index * CHUNK))
        target.appendBytes(bytes)
    }

    fun open(handle: String, descriptor: String, name: String): ByteArray =
        NativeAge.open(descriptor, name, part(handle, "file").readBytes())

    fun remove(handle: String) {
        part(handle, "file").delete()
        part(handle, "thumbnail").delete()
    }
}
