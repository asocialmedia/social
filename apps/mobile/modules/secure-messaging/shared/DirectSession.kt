package expo.modules.securemessaging

import com.wire.crypto.CoreCrypto
import com.wire.crypto.CoreCryptoContext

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

    suspend fun established(ctx: CoreCryptoContext) = ctx.proteusSessionExists(id)

    suspend fun receive(envelope: ByteArray): ByteArray = client.transaction { receive(it, envelope) }

    suspend fun receive(ctx: CoreCryptoContext, envelope: ByteArray): ByteArray {
        val payload = ctx.proteusDecryptSafe(id, envelope)
        check(ctx.proteusFingerprintRemote(id) == verifiedPeer)
        check(payload.size >= context.size && context.indices.all { context[it] == payload[it] })
        return payload.copyOfRange(context.size, payload.size)
    }

    suspend fun send(plaintext: ByteArray, prekey: ByteArray? = null): ByteArray =
        client.transaction { send(it, plaintext, prekey) }

    suspend fun send(ctx: CoreCryptoContext, plaintext: ByteArray, prekey: ByteArray?): ByteArray {
        if (!ctx.proteusSessionExists(id)) {
            ctx.proteusSessionFromPrekey(id, requireNotNull(prekey))
        }
        check(ctx.proteusFingerprintRemote(id) == verifiedPeer)
        return ctx.proteusEncrypt(id, context + plaintext)
    }
}
