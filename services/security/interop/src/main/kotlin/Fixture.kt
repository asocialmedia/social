import com.wire.crypto.CoreCrypto
import com.wire.crypto.DatabaseKey
import com.wire.crypto.openDatabase
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.runBlocking

fun main() = runBlocking {
    val directory = Files.createTempDirectory("asm-native-")
    val secret = ByteArray(32).also { SecureRandom().nextBytes(it) }
    try {
        DatabaseKey(secret).use { key ->
            openDatabase(directory.resolve("test.db").toString(), key).use { database ->
                val client = CoreCrypto(database)
                try {
                    client.transaction { ctx ->
                        ctx.proteusInit()
                        println(ctx.proteusFingerprint())
                        println(Base64.getEncoder().encodeToString(ctx.proteusNewPrekeyAuto().pkb))
                    }
                    val peer = readln()
                    val encrypted = Base64.getDecoder().decode(readln())
                    val prekey = Base64.getDecoder().decode(readln())
                    val direct = DirectSession(client, "interop", peer)
                    check(direct.receive(encrypted).contentEquals(byteArrayOf(23, 4)))
                    check(runCatching { direct.receive(encrypted) }.isFailure)
                    println(Base64.getEncoder().encodeToString(direct.send(byteArrayOf(31, 7))))
                    val initiated = DirectSession(client, "native-first", peer)
                    val first = initiated.send(byteArrayOf(42), prekey)
                    println(Base64.getEncoder().encodeToString(first))
                    verifyGroup(client)
                } finally {
                    client.close()
                }
            }
        }
    } finally {
        secret.fill(0)
        directory.toFile().deleteRecursively()
    }
}
