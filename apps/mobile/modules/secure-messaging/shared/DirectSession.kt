package expo.modules.securemessaging

import com.wire.crypto.CoreCrypto

class DirectSession(
    private val client: CoreCrypto,
    room: String,
    private val verifiedPeer: String
) {
    init {
        require(room.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        require(verifiedPeer.matches(Regex("[a-fA-F0-9]{64}")))
    }

    private val id = """["$room","$verifiedPeer"]"""
    private val context = "[\"asm-direct\",1,\"$room\"]\n".encodeToByteArray()

    suspend fun receive(envelope: ByteArray): ByteArray = client.transaction { ctx ->
        val payload = ctx.proteusDecryptSafe(id, envelope)
        check(ctx.proteusFingerprintRemote(id) == verifiedPeer)
        check(payload.size >= context.size && context.indices.all { context[it] == payload[it] })
        payload.copyOfRange(context.size, payload.size)
    }

    suspend fun send(plaintext: ByteArray, prekey: ByteArray? = null): ByteArray = client.transaction { ctx ->
        if (!ctx.proteusSessionExists(id)) {
            ctx.proteusSessionFromPrekey(id, requireNotNull(prekey))
        }
        check(ctx.proteusFingerprintRemote(id) == verifiedPeer)
        ctx.proteusEncrypt(id, context + plaintext)
    }
}
