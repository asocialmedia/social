package org.asocialmedia.interop

import android.app.Instrumentation
import android.os.Bundle
import expo.modules.securemessaging.*
import java.security.KeyStore
import java.security.SecureRandom
import java.util.UUID
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*

class DeviceCheck : Instrumentation() {
    override fun onCreate(arguments: Bundle?) = start()

    override fun onStart() {
        val result = runCatching { runBlocking { testDevice() } }
        finish(if (result.isSuccess) -1 else 0, Bundle().apply {
            putString("check", result.exceptionOrNull()?.javaClass?.name ?: "passed")
        })
    }

    private suspend fun testDevice() {
        val bytes = ByteArray(524289) { 73 }
        val preview = byteArrayOf(8, 4)
        val sealed = NativeAge.prepare(bytes, preview)
        check(NativeAge.open(sealed.descriptor, "file", sealed.file).contentEquals(bytes))
        check(NativeAge.open(sealed.descriptor, "thumbnail", requireNotNull(sealed.thumbnail)).contentEquals(preview))
        check(runCatching { NativeAge.open(sealed.descriptor, "file", sealed.thumbnail) }.isFailure)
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
        val read = """{"op":"read"}"""
        send("""{"op":"stage","expected":0,"payload":{"format":"asm-direct-text-v1","id":"one","sender":"phone","senderDevice":"$id","text":"hello, Café"},"targets":[{"recipient":"tablet","device":"$other","fingerprint":"$peer","prekey":"$prekey"}]}""")
        val pending = send(read)
        check(pending == send(read))
        val batch = Json.parseToJsonElement(pending).jsonObject.getValue("batch").jsonObject
        val packet = batch.getValue("packets").jsonArray.single().jsonObject.getValue("ciphertext")
        val item = """{"op":"receive","fingerprint":"$fingerprint","item":{"seq":1,"sender":"phone","senderDevice":"$id","id":"one","ciphertext":$packet}}"""
        receive(item)
        check("hello" in receive(read))
        val search = """{"op":"search","tokens":["cafe","hello"]}"""
        check("Café" in receive(search))
        check("Café" !in receive(search.replace("hello", "absent")))
        check("Café" !in receive("""{"op":"search","tokens":["cafe"],"before":1}"""))
        check(runCatching { receive(item) }.isFailure)
        send("""{"op":"confirm","id":"one","sequence":1}""")
        check("hello" in send(read))
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.deleteEntry("asm.private.v1.$id")
        check(runCatching { SigningKeys.load(id) }.isFailure)
    }
}
