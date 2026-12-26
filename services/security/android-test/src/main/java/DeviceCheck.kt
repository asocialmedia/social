package org.asocialmedia.interop

import android.app.Instrumentation
import android.os.Bundle
import expo.modules.securemessaging.*
import java.security.SecureRandom
import java.util.UUID
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*

class DeviceCheck : Instrumentation() {
    override fun onCreate(arguments: Bundle?) = start()

    override fun onStart() {
        val result = runCatching { runBlocking { testDevice() } }
        finish(if (result.isSuccess) -1 else 0, Bundle().apply {
            val failure = result.exceptionOrNull()
            putString("check", if (failure == null) "passed" else failure.javaClass.name + " " + failure.stackTrace.take(4).joinToString())
        })
    }

    private suspend fun testDevice() {
        val bytes = ByteArray(524289) { 73 }
        val preview = byteArrayOf(8, 4)
        val sealed = NativeAge.prepare(bytes, preview)
        check(NativeAge.open(sealed.descriptor, "file", sealed.file).contentEquals(bytes))
        check(NativeAge.open(sealed.descriptor, "thumbnail", requireNotNull(sealed.thumbnail)).contentEquals(preview))
        check(runCatching { NativeAge.open(sealed.descriptor, "file", sealed.thumbnail) }.isFailure)
        val parts = EncryptedParts(targetContext.cacheDir)
        val source = parts.store(sealed)
        val destination = parts.create()
        val first = parts.read(source, "file", 0)
        val last = parts.read(source, "file", 1)
        check(runCatching { parts.append(destination, 1, sealed.file.size, last) }.isFailure)
        parts.append(destination, 0, sealed.file.size, first)
        check(runCatching { parts.open(destination, sealed.descriptor, "file") }.isFailure)
        parts.append(destination, 1, sealed.file.size, last)
        check(parts.open(destination, sealed.descriptor, "file").contentEquals(bytes))
        parts.remove(destination)
        parts.remove(source)
        check(runCatching { parts.read(source, "file", 0) }.isFailure)
        val directory = targetContext.noBackupFilesDir
        val id = UUID.randomUUID().toString()
        val other = UUID.randomUUID().toString()
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val second = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val signer = SigningKeys.load(id, true)
        check(SigningKeys.load(id).thumbprint == signer.thumbprint)
        check(signer.sign("phone", id, "dm", """{"op":"read"}""").split(".").size == 3)
        val fingerprint = DeviceStore.access(directory, id, key, null) { _, value -> value }
        val (peer, prekey) = DeviceStore.access(directory, other, second, null) { client, value ->
            value to client.transaction { it.proteusNewPrekeyAuto().pkb.toHexString() }
        }
        suspend fun send(command: String) = DeviceStore.access(directory, id, key, fingerprint) { client, _ ->
            DirectMailbox(client, "dm").execute(command)
        }
        suspend fun receive(command: String) = DeviceStore.access(directory, other, second, peer) { client, _ ->
            DirectMailbox(client, "dm").execute(command)
        }
        suspend fun recipient() = DeviceStore.access(directory, other, second, peer) { client, _ ->
            PrivateArchive.recipient(client)
        }
        val destinationKey = recipient()
        val read = """{"op":"read"}"""
        val info = buildJsonObject {
            put("name", "attachment.jpg")
            put("descriptor", sealed.descriptor)
            put("sizes", buildJsonObject {
                put("file", sealed.file.size)
                put("thumbnail", sealed.thumbnail.size)
            })
        }
        send("""{"op":"stage","expected":0,"payload":{"format":"asm-direct-text-v1","id":"one","sender":"phone","senderDevice":"$id","text":"hello, Café","attachment":$info},"targets":[{"recipient":"tablet","device":"$other","fingerprint":"$peer","prekey":"$prekey"}]}""")
        val pending = send(read)
        check(send("""{"op":"history"}""") == """{"lines":[],"more":false}""")
        check(pending == send(read))
        val batch = Json.parseToJsonElement(pending).jsonObject.getValue("batch").jsonObject
        check(batch.getValue("files") == info.getValue("sizes"))
        check("attachment.jpg" !in batch.toString() && "AGE-SECRET" !in batch.toString())
        val packet = batch.getValue("packets").jsonArray.single().jsonObject.getValue("ciphertext")
        val item = """{"op":"receive","fingerprint":"$fingerprint","item":{"seq":1,"sender":"phone","senderDevice":"$id","id":"one","ciphertext":$packet}}"""
        receive(item)
        val restored = Json.parseToJsonElement(receive(read)).jsonObject.getValue("lines").jsonArray.single().jsonObject
        check(restored.getValue("attachment") == info)
        check("hello" in receive("""{"op":"search","tokens":["attachment.jpg"]}"""))
        check("hello" in receive(read))
        val search = """{"op":"search","tokens":["cafe","hello"]}"""
        check("Café" in receive(search))
        check("Café" !in receive(search.replace("hello", "absent")))
        check("Café" !in receive("""{"op":"search","tokens":["cafe"],"before":1}"""))
        check(runCatching { receive(item) }.isFailure)
        send("""{"op":"confirm","id":"one","sequence":1}""")
        check("hello" in send(read))
        suspend fun den(uuid: String, privateKey: ByteArray, expected: String, command: String) =
            DeviceStore.access(directory, uuid, privateKey, expected) { client, _ ->
                DenSession.execute(client, uuid, "test-den", Json.parseToJsonElement(command).jsonObject)
            }
        suspend fun owner(command: String) = den(id, key, fingerprint, command)
        suspend fun guest(command: String) = den(other, second, peer, command)
        val roster = """{"format":"asm-den-mls-v1","id":"${UUID.randomUUID()}","version":3,"owner":"phone","members":[{"user":"phone","device":"$id"},{"user":"tablet","device":"$other"}]}"""
        val offer = guest("""{"op":"offer"}""")
        val welcome = owner("""{"op":"create","group":$roster,"packages":[$offer]}""")
        val join = """{"op":"join","group":$roster,"welcome":$welcome}"""
        check(runCatching { guest(join.replace("tablet","wrong")) }.isFailure)
        guest(join)
        check(runCatching { guest(join) }.isFailure)
        val readDen = """{"op":"read","group":$roster}"""
        val messageId = UUID.randomUUID()
        guest("""{"op":"stage","group":$roster,"expected":0,"payload":{"format":"asm-den-text-v1","id":"$messageId","sender":"tablet","senderDevice":"$other","text":"den message"}}""")
        val outgoing = guest(readDen)
        check(guest(readDen) == outgoing)
        val packets = Json.parseToJsonElement(outgoing).jsonObject.getValue("batch").jsonObject.getValue("packets").jsonArray
        val encrypted = packets.single().jsonObject.getValue("ciphertext")
        val delivered = """{"op":"receive","group":$roster,"item":{"seq":1,"sender":"tablet","senderDevice":"$other","id":"$messageId","ciphertext":$encrypted}}"""
        check(runCatching { owner(delivered.replace("tablet\",\"senderDevice", "unknown\",\"senderDevice")) }.isFailure)
        owner(delivered)
        check(runCatching { owner(delivered) }.isFailure)
        guest("""{"op":"confirm","group":$roster,"id":"$messageId","sequence":1}""")
        check("den message" in guest(readDen) && "den message" in owner(readDen))
        check("Café" in send(read))
        check(destinationKey == recipient())
        val replacement = JsonObject(Json.parseToJsonElement(roster).jsonObject + ("id" to JsonPrimitive(UUID.randomUUID().toString())))
        val nextOffer = guest("""{"op":"offer"}""")
        val nextWelcome = owner("""{"op":"create","group":$replacement,"packages":[$nextOffer]}""")
        guest("""{"op":"join","group":$replacement,"welcome":$nextWelcome}""")
        val currentRead = """{"op":"read","group":$replacement}"""
        val currentBefore = owner(currentRead)
        check("den message" !in currentBefore)
        val earlierExport = owner("""{"op":"export","group":$roster,"recipient":"$destinationKey"}""")
        val earlierBlob = java.util.Base64.getDecoder().decode(earlierExport)
        check(owner(currentRead) == currentBefore)
        check("den message" in owner(readDen))
        val export = send("""{"op":"export","recipient":"$destinationKey"}""")
        val blob = java.util.Base64.getDecoder().decode(export)
        DeviceStore.access(directory, id, key, fingerprint) { client, _ ->
            PrivateArchive.recipient(client)
            check(runCatching { PrivateArchive.view(client, blob.copyOf()) }.isFailure)
        }
        DeviceStore.access(directory, other, second, peer) { client, _ ->
            val earlier = PrivateArchive.view(client, earlierBlob).getValue("lines").jsonArray.single().jsonObject
            check(earlier.getValue("id").jsonPrimitive.content == messageId.toString())
            check(earlier.getValue("text").jsonPrimitive.content == "den message")
            val view = PrivateArchive.view(client, blob.copyOf()).toString()
            check("Café" in view && "AGE-SECRET" !in view && "attachment.jpg" !in view && "senderDevice" !in view)
            check(runCatching { PrivateArchive.view(client, blob.copyOf(blob.size - 1)) }.isFailure)
            val rows = (1..52).map { number ->
                buildJsonObject {
                    put("sequence", number)
                    put("sender", "local")
                    put("id", "item-$number")
                    put("text", "sample")
                }
            }
            val history = PrivateArchive.export(rows, destinationKey)
            val page = PrivateArchive.view(client, history.copyOf())
            check(page.getValue("more").jsonPrimitive.boolean && page.getValue("lines").jsonArray.size == 50)
            check(PrivateArchive.view(client, history, 3).getValue("lines").jsonArray.size == 2)
        }
        for (sequence in 2..52) {
            send("""{"op":"stage","expected":${sequence-1},"payload":{"format":"asm-direct-text-v1","id":"saved$sequence","sender":"phone","senderDevice":"$id","text":"saved $sequence"},"targets":[{"recipient":"tablet","device":"$other","fingerprint":"$peer"}]}""")
            send("""{"op":"confirm","id":"saved$sequence","sequence":$sequence}""")
        }
        val newest = Json.parseToJsonElement(send("""{"op":"history"}""")).jsonObject
        val newestLines = newest.getValue("lines").jsonArray
        check(newest.getValue("more").jsonPrimitive.boolean && newestLines.size == 50)
        check(newestLines.first().jsonObject.getValue("id").jsonPrimitive.content == "saved3")
        val oldest = Json.parseToJsonElement(send("""{"op":"history","before":3}""")).jsonObject
        check(!oldest.getValue("more").jsonPrimitive.boolean)
        check(oldest.getValue("lines").jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content } == listOf("one", "saved2"))
        check("den message" in owner("""{"op":"history","group":$roster}"""))
        check("saved52" in send(read))
        check(runCatching { DeviceStore.forget(directory, id, key, peer) }.isFailure)
        check("saved52" in send(read))
        DeviceStore.forget(directory, id, key, fingerprint)
        SigningKeys.forget(id)
        check(directory.listFiles()?.none { it.name.startsWith("asm-private-$id.db") } == true)
        check(runCatching { send(read) }.isFailure)
        check(destinationKey == recipient())
        check(runCatching { SigningKeys.load(id) }.isFailure)
    }
}
