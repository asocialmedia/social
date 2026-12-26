package expo.modules.securemessaging

import com.wire.crypto.CoreCrypto
import com.wire.crypto.DatabaseKey
import com.wire.crypto.openDatabase
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

object DeviceStore {
    private val writer = Mutex()

    suspend fun <T> access(
        directory: File,
        device: String,
        secret: ByteArray,
        expected: String?,
        action: suspend (CoreCrypto, String) -> T
    ): T = withContext(Dispatchers.IO) {
        writer.withLock {
            require(UUID.fromString(device).toString() == device)
            require(secret.size == 32)
            val file = File(directory, "asm-private-$device.db")
            // Never create a replacement when resuming an enrolled device.
            if (expected != null) {
                check(file.isFile && file.length() > 0)
                require(expected.matches(Regex("[a-f0-9]{64}")))
            }
            DatabaseKey(secret).use { key ->
                openDatabase(file.absolutePath, key).use { database ->
                    val client = CoreCrypto(database)
                    try {
                        val fingerprint = client.transaction { ctx ->
                            ctx.proteusInit()
                            ctx.proteusFingerprint()
                        }
                        check(expected == null || expected == fingerprint)
                        action(client, fingerprint)
                    } finally {
                        client.close()
                    }
                }
            }
        }
    }
}
