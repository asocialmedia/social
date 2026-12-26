import expo.modules.securemessaging.DeviceStore
import expo.modules.securemessaging.DirectSession
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import kotlinx.coroutines.runBlocking

fun main() = runBlocking {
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
            verifyGroup(client)
        }
    } finally {
        secret.fill(0)
        directory.deleteRecursively()
    }
}
