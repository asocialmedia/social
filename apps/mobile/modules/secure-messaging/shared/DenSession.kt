package expo.modules.securemessaging

import com.wire.crypto.*
import java.security.MessageDigest
import java.util.Base64
import kotlinx.serialization.json.*

private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
private fun member(device: String) = ClientId(Uuid(device), DeviceId(1uL), "asocialmedia.cc")
private fun JsonObject.field(key: String) = getValue(key).jsonPrimitive.content

private fun packet(bytes: ByteArray) = buildJsonObject {
    put("bytes", Base64.getUrlEncoder().withoutPadding().encodeToString(bytes))
    put("fingerprint", Base64.getEncoder().encodeToString(digest(bytes)))
}

private fun verified(value: JsonElement): ByteArray {
    val bytes = Base64.getUrlDecoder().decode(value.jsonObject.field("bytes"))
    check(packet(bytes) == value)
    return bytes
}

private class SetupTransport : MlsTransport {
    var welcome: ByteArray? = null
    override suspend fun sendCommitBundle(commitBundle: CommitBundle) {
        check(welcome == null)
        welcome = requireNotNull(commitBundle.welcome).serialize()
    }
    override suspend fun prepareForTransport(historySecret: HistorySecret): ByteArray = error("Unexpected history")
}

class DenSession private constructor(
    private val client: CoreCrypto,
    private val local: String,
    private val credential: CredentialRef,
    private val transport: SetupTransport,
    private val group: JsonObject,
    val scope: String
) {
    companion object {
        suspend fun execute(client: CoreCrypto, device: String, room: String, request: JsonObject): String {
            val id = member(device)
            val transport = SetupTransport()
            client.transaction { ctx -> ctx.mlsInit(id, transport) }
            val credentials = client.getCredentials()
            check(credentials.size <= 1)
            val credential = credentials.firstOrNull() ?: client.transaction { ctx ->
                ctx.addCredential(Credential.basic(CipherSuite.MLS_128_DHKEMX25519_AES128GCM_SHA256_ED25519, id))
            }
            check(credential.clientId().copyBytes().contentEquals(id.copyBytes()))
            if (request.field("op") == "offer") {
                return client.transaction { ctx -> packet(ctx.generateKeyPackage(credential).serialize()).toString() }
            }
            val group = request.getValue("group").jsonObject
            val canonical = JsonArray(listOf(JsonPrimitive(room), group)).toString().encodeToByteArray()
            val scope = "mls_" + Base64.getUrlEncoder().withoutPadding().encodeToString(digest(canonical))
            val den = DenSession(client, device, credential, transport, group, scope)
            return when (request.field("op")) {
                "join" -> den.join(request.getValue("welcome"))
                "create" -> den.create(request.getValue("packages").jsonArray)
                "validate" -> client.transaction { ctx -> den.validate(ctx); "true" }
                else -> DirectMailbox(client, scope, den).execute(request.toString())
            }
        }
    }

    private val conversation = ConversationId(scope.encodeToByteArray())
    private val members = group.getValue("members").jsonArray.map { it.jsonObject }
    private val devices = members.map { it.field("device") }

    init {
        require(devices.size in 2..256 && devices.distinct().size == devices.size && local in devices)
    }

    suspend fun validate(ctx: CoreCryptoContext) {
        val roster = ctx.getClientIds(conversation)
        val expected = devices.map { member(it).copyBytes().toHexString() }.toMutableSet()
        check(expected.size == devices.size && roster.size == expected.size)
        for (entry in roster) check(expected.remove(entry.copyBytes().toHexString()))
    }

    private suspend fun join(welcome: JsonElement): String = client.transaction { ctx ->
        val joined = ctx.processWelcomeMessage(Welcome(verified(welcome)))
        check(joined.copyBytes().contentEquals(conversation.copyBytes()))
        validate(ctx)
        "true"
    }

    private suspend fun create(packages: JsonArray): String {
        require(packages.size == devices.size - 1 && packages.distinct().size == packages.size)
        val keys = packages.map { KeyPackage(verified(it)) }
        client.transaction { ctx -> ctx.createConversation(conversation, credential, null) }
        client.transaction { ctx -> ctx.addClientsToConversation(conversation, keys) }
        client.transaction { ctx -> validate(ctx) }
        return packet(requireNotNull(transport.welcome)).toString()
    }

    suspend fun encrypt(ctx: CoreCryptoContext, payload: JsonObject): List<JsonObject> {
        val author = members.single { it.field("device") == local }
        check(payload.field("sender") == author.field("user") && payload.field("senderDevice") == local)
        check(payload.field("format") == "asm-den-text-v1")
        val body = JsonObject(payload - "sender" - "senderDevice").toString().encodeToByteArray()
        val ciphertext = ctx.encryptMessage(conversation, body).toHexString()
        check(ciphertext.length.toLong() * (members.size - 1) <= 745000)
        return members.filter { it.field("device") != local }.map {
            buildJsonObject {
                put("recipient", it.field("user"))
                put("device", it.field("device"))
                put("ciphertext", ciphertext)
            }
        }
    }

    suspend fun receive(ctx: CoreCryptoContext, item: JsonObject): JsonObject {
        val device = item.field("senderDevice")
        check(device != local && members.single { it.field("device") == device }.field("user") == item.field("sender"))
        val value = ctx.decryptMessage(conversation, item.field("ciphertext").hexToByteArray())
        check(value is DecryptedMessage.ApplicationMessage)
        check(value.senderClientId.copyBytes().contentEquals(member(device).copyBytes()))
        val payload = Json.parseToJsonElement(value.plaintext.decodeToString(throwOnInvalidSequence = true)).jsonObject
        check(payload.field("format") == "asm-den-text-v1")
        return JsonObject(payload + mapOf("sender" to item.getValue("sender"), "senderDevice" to item.getValue("senderDevice")))
    }
}
