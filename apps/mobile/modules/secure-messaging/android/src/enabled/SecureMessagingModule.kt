package expo.modules.securemessaging

import android.content.pm.ApplicationInfo
import com.wire.crypto.CoreCrypto
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.serialization.json.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class SecureMessagingModule : Module() {
    private val context get() = requireNotNull(appContext.reactContext)
    private val files by lazy { TransferFiles(context.applicationContext) }
    private val enabled get() = android.os.Process.is64Bit() &&
        (BuildConfig.DELIVERY_PILOT || (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0)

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
        Constant("pilot") { BuildConfig.DELIVERY_PILOT }

        AsyncFunction("identity") Coroutine { device: String, key: ByteArray, expected: String? ->
            access(device, key, expected) { _, fingerprint ->
                SigningKeys.load(device, expected == null)
                fingerprint
            }
        }

        AsyncFunction("forget") Coroutine { device: String, key: ByteArray, expected: String ->
            try {
                check(enabled)
                DeviceStore.forget(context.noBackupFilesDir, device, key, expected)
                SigningKeys.forget(device)
            } finally {
                key.fill(0)
            }
        }

        AsyncFunction("thumbprint") { device: String ->
            check(enabled)
            SigningKeys.load(device).thumbprint
        }

        AsyncFunction("verifyDirectory") { pin: String, token: String, signed: String, owner: String, rows: String ->
            check(enabled)
            DirectoryVerifier.verify(pin, token, signed, owner, rows)
        }

        AsyncFunction("sign") { actor: String, device: String, room: String, command: String ->
            check(enabled)
            SigningKeys.load(device).sign(actor, device, room, command)
        }

        AsyncFunction("signGroup") { actor: String, device: String, room: String, command: String, group: String ->
            check(enabled)
            SigningKeys.load(device).sign(actor, device, room, command, group)
        }

        AsyncFunction("prekey") Coroutine { device: String, key: ByteArray, expected: String ->
            access(device, key, expected) { client, _ ->
                client.transaction { ctx -> ctx.proteusNewPrekeyAuto().pkb }
            }
        }

        AsyncFunction("transfer") Coroutine { command: String ->
            check(enabled && command.length in 1..750000)
            withContext(Dispatchers.IO) {
                try {
                    files.execute(command)
                } catch (_: Exception) {
                    error("Private file transfer unavailable")
                }
            }
        }

        AsyncFunction("mailbox") Coroutine { device: String, key: ByteArray, expected: String, room: String, command: String ->
            try {
                require(command.length in 1..2_100_000)
                val request = Json.parseToJsonElement(command).jsonObject
                val operation = request.getValue("op").jsonPrimitive.content
                val result = access(device, key, expected) { client, _ ->
                    when {
                        operation == "recipient" -> JsonPrimitive(PrivateArchive.recipient(client)).toString()
                        operation == "viewArchive" -> PrivateArchive.view(
                            client,
                            files.archive(request.getValue("uri").jsonPrimitive.content),
                            request["before"]?.jsonPrimitive?.long ?: Long.MAX_VALUE
                        ).toString()
                        "group" in request || operation == "offer" -> DenSession.execute(client, device, room, request)
                        else -> DirectMailbox(client, room).execute(command)
                    }
                }
                if (operation == "export") {
                    withContext(Dispatchers.IO) {
                        files.saveArchive(request.getValue("directory").jsonPrimitive.content, result)
                    }
                    "true"
                } else {
                    result
                }
            } catch (_: Exception) {
                error("Private mailbox operation failed")
            } finally {
                key.fill(0)
            }
        }
    }
}
