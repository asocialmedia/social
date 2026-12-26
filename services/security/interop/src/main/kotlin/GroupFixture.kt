import com.wire.crypto.CipherSuite
import com.wire.crypto.ClientId
import com.wire.crypto.CommitBundle
import com.wire.crypto.ConversationId
import com.wire.crypto.CoreCrypto
import com.wire.crypto.Credential
import com.wire.crypto.DecryptedMessage
import com.wire.crypto.DeviceId
import com.wire.crypto.HistorySecret
import com.wire.crypto.MlsTransport
import com.wire.crypto.Uuid
import com.wire.crypto.Welcome
import java.util.Base64
import java.util.UUID

private object LocalTransport : MlsTransport {
    override suspend fun sendCommitBundle(commitBundle: CommitBundle) = error("Unexpected commit")
    override suspend fun prepareForTransport(historySecret: HistorySecret): ByteArray = error("Unexpected history")
}

private fun member(uuid: String) = ClientId(Uuid(uuid), DeviceId(1uL), "asocialmedia.cc")

suspend fun verifyGroup(client: CoreCrypto) {
    val uuid = UUID.randomUUID().toString()
    val local = member(uuid)
    val suite = CipherSuite.MLS_128_DHKEMX25519_AES128GCM_SHA256_ED25519
    client.transaction { ctx -> ctx.mlsInit(local, LocalTransport) }
    val credential = client.transaction { ctx -> ctx.addCredential(Credential.basic(suite, local)) }
    val packet = client.transaction { ctx -> ctx.generateKeyPackage(credential) }
    println(uuid)
    println(Base64.getEncoder().encodeToString(packet.serialize()))

    // This fixture uses the local process pipes as a trusted exchange.
    val owner = member(readln())
    val room = ConversationId("native-den".encodeToByteArray())
    val welcome = Welcome(Base64.getDecoder().decode(readln()))
    client.transaction { ctx ->
        val joined = ctx.processWelcomeMessage(welcome)
        check(joined.copyBytes().contentEquals(room.copyBytes()))
        val roster = ctx.getClientIds(room)
        check(roster.size == 2)
        for (expected in listOf(owner, local)) {
            check(roster.any { it.copyBytes().contentEquals(expected.copyBytes()) })
        }
    }
    val ciphertext = Base64.getDecoder().decode(readln())
    suspend fun receive(expected: ClientId) = client.transaction { ctx ->
        val value = ctx.decryptMessage(room, ciphertext)
        check(value is DecryptedMessage.ApplicationMessage)
        check(value.senderClientId.copyBytes().contentEquals(expected.copyBytes()))
        check(value.plaintext.contentEquals(byteArrayOf(44, 5)))
    }
    check(runCatching { receive(local) }.isFailure)
    receive(owner)
    check(runCatching { receive(owner) }.isFailure)
    val reply = client.transaction { ctx -> ctx.encryptMessage(room, byteArrayOf(51, 6)) }
    println(Base64.getEncoder().encodeToString(reply))
}
