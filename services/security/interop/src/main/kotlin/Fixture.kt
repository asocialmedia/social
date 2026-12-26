import expo.modules.securemessaging.DeviceStore
import expo.modules.securemessaging.DenSession
import expo.modules.securemessaging.PrivateArchive
import expo.modules.securemessaging.DeliverySigner
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import expo.modules.securemessaging.DirectSession
import expo.modules.securemessaging.DirectMailbox
import expo.modules.securemessaging.NativeAge
import kotlinx.serialization.json.*
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.runBlocking

fun main() = runBlocking {
    if (System.getenv("ASM_VERIFY_DIRECTORY") == "1") {
        val pin = readln()
        val token = readln()
        val signed = readln()
        val owner = readln()
        val rows = readln()
        check(expo.modules.securemessaging.DirectoryVerifier.verify(pin, token, signed, owner, rows) == readln())
        check(runCatching { expo.modules.securemessaging.DirectoryVerifier.verify(pin, token, signed, owner, "[]") }.isFailure)
        check(runCatching { expo.modules.securemessaging.DirectoryVerifier.verify(pin, token, signed, "wrong", rows) }.isFailure)
        return@runBlocking
    }
    val directory = Files.createTempDirectory("asm-native-").toFile()
    val id = UUID.randomUUID().toString()
    val secret = ByteArray(32).also { SecureRandom().nextBytes(it) }
    try {
        val fingerprint = DeviceStore.access(directory, id, secret, null) { client, identity ->
            println(identity)
            val prekey = client.transaction { ctx -> ctx.proteusNewPrekeyAuto().pkb }
            println(Base64.getEncoder().encodeToString(prekey))
            identity
        }
        val pair = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }.generateKeyPair()
        val signer = DeliverySigner(pair.public as ECPublicKey, pair.private)
        println(id)
        println(signer.thumbprint)
        println(signer.sign("native",id,"interop","""{"op":"enroll","fingerprint":"$fingerprint"}"""))
        val peer = readln()
        val encrypted = Base64.getDecoder().decode(readln())
        val prekey = Base64.getDecoder().decode(readln())
        check(runCatching {
            DeviceStore.access(directory, id, secret, peer) { _, _ -> Unit }
        }.isFailure)
        check(runCatching {
            DeviceStore.access(directory, UUID.randomUUID().toString(), secret, fingerprint) { _, _ -> Unit }
        }.isFailure)
        DeviceStore.access(directory, id, secret, fingerprint) { client, _ ->
            val direct = DirectSession(client, "interop", peer)
            check(direct.receive(encrypted).contentEquals(byteArrayOf(23, 4)))
        }
        DeviceStore.access(directory, id, secret, fingerprint) { client, _ ->
            val direct = DirectSession(client, "interop", peer)
            check(runCatching { direct.receive(encrypted) }.isFailure)
            println(Base64.getEncoder().encodeToString(direct.send(byteArrayOf(31, 7))))
            val initiated = DirectSession(client, "native-first", peer)
            val first = initiated.send(byteArrayOf(42), prekey)
            println(Base64.getEncoder().encodeToString(first))
            verifyGroup(client, id)
        }
        suspend fun mailbox(command: String) = DeviceStore.access(directory, id, secret, fingerprint) { client, _ ->
            DirectMailbox(client, "mobile-dm").execute(command)
        }
        val key = readln()
        val stage = """{"op":"stage","expected":0,"payload":{"format":"asm-direct-text-v1","id":"one","sender":"native","senderDevice":"$id","text":"from Android"},"targets":[{"recipient":"browser","device":"web","fingerprint":"$peer","prekey":"$key"}]}"""
        val read = """{"op":"read"}"""
        mailbox(stage)
        val staged = mailbox(read)
        val emptyPage = """{"lines":[],"more":false}"""
        check(mailbox("""{"op":"history"}""") == emptyPage)
        check(mailbox(read) == staged)
        check(runCatching { mailbox(stage) }.isFailure)
        check(runCatching { mailbox("""{"op":"confirm","id":"one","sequence":2}""") }.isFailure)
        check(staged == mailbox(read))
        println(staged)
        mailbox("""{"op":"confirm","id":"one","sequence":1}""")
        val packet = readln()
        val receive = """{"op":"receive","fingerprint":"$peer","item":{"id":"two","sender":"browser","senderDevice":"web","ciphertext":"$packet","seq":2}}"""
        check(runCatching { mailbox(receive.replace("two","wrong")) }.isFailure)
        mailbox(receive)
        check(runCatching { mailbox(receive) }.isFailure)
        val history = Json.parseToJsonElement(mailbox(read)).jsonObject
        check("batch" !in history)
        check(history.getValue("lines").jsonArray.map { it.jsonObject.getValue("text").jsonPrimitive.content } == listOf("from Android", "from Chromium"))
        val earlier = mailbox("""{"op":"history","before":2}""")
        check("from Android" in earlier && "from Chromium" !in earlier)
        check(mailbox("""{"op":"history","before":1}""") == emptyPage)
        check(runCatching { mailbox("""{"op":"history","before":0}""") }.isFailure)
        val descriptor = readln()
        val file = Base64.getDecoder().decode(readln())
        val preview = Base64.getDecoder().decode(readln())
        check(runCatching { NativeAge.open(descriptor,"file",preview) }.isFailure)
        val clear = NativeAge.open(descriptor,"file",file)
        val image = NativeAge.open(descriptor,"thumbnail",preview)
        check(clear.contentEquals(ByteArray(65537) { 81 }) && image.contentEquals(byteArrayOf(1,2,3)))
        val sealed = NativeAge.prepare(clear, image)
        println(sealed.descriptor)
        println(Base64.getEncoder().encodeToString(sealed.file))
        println(Base64.getEncoder().encodeToString(sealed.thumbnail))
        suspend fun den(command: String) = DeviceStore.access(directory, id, secret, fingerprint) { client, _ ->
            DenSession.execute(client, id, "interop", Json.parseToJsonElement(command).jsonObject)
        }
        val group = readln()
        val offer = readln()
        val invitation = den("""{"op":"create","group":$group,"packages":[$offer]}""")
        println(invitation)
        val messageId = UUID.randomUUID()
        den("""{"op":"stage","group":$group,"expected":0,"payload":{"format":"asm-den-text-v1","id":"$messageId","sender":"native","senderDevice":"$id","text":"native owner"}}""")
        val readDen = """{"op":"read","group":$group}"""
        val batch = Json.parseToJsonElement(den(readDen)).jsonObject.getValue("batch")
        println(signer.sign("native", id, "interop", batch.toString(), group))
        den("""{"op":"confirm","group":$group,"id":"$messageId","sequence":1}""")
        val reply = readln()
        den("""{"op":"receive","group":$group,"item":$reply}""")
        check("browser member" in den(readDen))
        val denPage = den("""{"op":"history","before":2,"group":$group}""")
        check("native owner" in denPage && "browser member" !in denPage)
        println(DeviceStore.access(directory, id, secret, fingerprint) { client, _ -> PrivateArchive.recipient(client) })
        val archive = Base64.getDecoder().decode(readln())
        DeviceStore.access(directory, id, secret, fingerprint) { client, _ ->
            check("transfer only" in PrivateArchive.view(client, archive).toString())
        }
        val recipient = readln()
        println(den("""{"op":"export","group":$group,"recipient":"$recipient"}"""))
    } finally {
        secret.fill(0)
        directory.deleteRecursively()
    }
}
