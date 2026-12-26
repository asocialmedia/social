package expo.modules.securemessaging

import android.content.pm.ApplicationInfo
import com.wire.crypto.CoreCrypto
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SecureMessagingModule : Module() {
    private val context get() = requireNotNull(appContext.reactContext)
    private val enabled get() = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

    private suspend fun <T> access(
        device: String,
        secret: ByteArray,
        expected: String?,
        action: suspend (CoreCrypto, String) -> T
    ): T {
        try {
            check(enabled)
            return DeviceStore.access(context.noBackupFilesDir, device, secret, expected, action)
        } finally {
            secret.fill(0)
        }
    }

    override fun definition() = ModuleDefinition {
        Name("SecureMessaging")
        Constant("available") { enabled }

        AsyncFunction("identity") Coroutine { device: String, key: ByteArray, expected: String? ->
            access(device, key, expected) { _, fingerprint ->
                SigningKeys.load(device, expected == null)
                fingerprint
            }
        }

        AsyncFunction("thumbprint") { device: String ->
            check(enabled)
            SigningKeys.load(device).thumbprint
        }

        AsyncFunction("sign") { actor: String, device: String, room: String, command: String ->
            check(enabled)
            SigningKeys.load(device).sign(actor, device, room, command)
        }

        AsyncFunction("prekey") Coroutine { device: String, key: ByteArray, expected: String ->
            access(device, key, expected) { client, _ ->
                client.transaction { ctx -> ctx.proteusNewPrekeyAuto().pkb }
            }
        }

        AsyncFunction("encrypt") Coroutine { device: String, key: ByteArray, expected: String, room: String, peer: String, plaintext: ByteArray, prekey: ByteArray? ->
            require(plaintext.size in 1..120_000 && (prekey == null || prekey.size in 1..8192))
            access(device, key, expected) { client, _ ->
                DirectSession(client, room, peer).send(plaintext, prekey)
            }
        }

        AsyncFunction("decrypt") Coroutine { device: String, key: ByteArray, expected: String, room: String, peer: String, ciphertext: ByteArray ->
            require(ciphertext.size in 1..131_072)
            access(device, key, expected) { client, _ ->
                DirectSession(client, room, peer).receive(ciphertext)
            }
        }
    }
}
