package expo.modules.securemessaging

import com.nimbusds.jose.JOSEObjectType
import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.JWSHeader
import com.nimbusds.jose.crypto.ECDSASigner
import com.nimbusds.jose.jwk.Curve
import com.nimbusds.jose.jwk.ECKey
import com.nimbusds.jose.util.JSONObjectUtils
import com.nimbusds.jwt.JWTClaimsSet
import com.nimbusds.jwt.SignedJWT
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.util.Date
import java.util.UUID

class DeliverySigner(publicKey: ECPublicKey, private val signingKey: PrivateKey) {
    private val publicJwk = ECKey.Builder(Curve.P_256, publicKey).build()
    val thumbprint: String get() = publicJwk.computeThumbprint().toString()

    fun sign(actor: String, device: String, room: String, command: String, group: String? = null): String {
        val valid = Regex("[a-zA-Z0-9_-]{1,128}")
        require(actor.matches(valid) && device.matches(valid) && room.matches(valid))
        require(command.length in 1..745_000 && (group == null || group.length in 1..64000))
        val header = JWSHeader.Builder(JWSAlgorithm.ES256)
            .type(JOSEObjectType("asm-device-command+jwt"))
            .jwk(publicJwk)
            .build()
        val now = Date()
        val claims = JWTClaimsSet.Builder()
            .issuer(actor)
            .subject(device)
            .audience("asm:delivery:$room")
            .jwtID(UUID.randomUUID().toString())
            .issueTime(now)
            .expirationTime(Date(now.time + 60_000))
            .claim("command", JSONObjectUtils.parse(command))
            .apply { if (group != null) claim("group", JSONObjectUtils.parse(group)) }
            .build()
        val token = SignedJWT(header, claims)
        token.sign(ECDSASigner(signingKey, Curve.P_256))
        return token.serialize().also { require(it.length <= 999998) }
    }
}
