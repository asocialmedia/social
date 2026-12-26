package expo.modules.securemessaging

import com.nimbusds.jose.JWSAlgorithm
import com.nimbusds.jose.crypto.ECDSAVerifier
import com.nimbusds.jose.jwk.Curve
import com.nimbusds.jose.jwk.ECKey
import com.nimbusds.jwt.SignedJWT
import java.security.MessageDigest

object DirectoryVerifier {
    private fun digest(value: String) =
        MessageDigest.getInstance("SHA-256").digest(value.encodeToByteArray()).toHexString()

    fun verify(pin: String, token: String, signed: String, owner: String, rows: String): String {
        require(token.length in 1..2048)
        val key = ECKey.parse(pin)
        require(!key.isPrivate && key.curve == Curve.P_256)
        val proof = SignedJWT.parse(token)
        require(proof.header.algorithm == JWSAlgorithm.ES256 && proof.header.type?.type == "asm-directory+jwt")
        require(proof.verify(ECDSAVerifier(key)))
        val claims = proof.jwtClaimsSet
        val now = System.currentTimeMillis()
        val issued = claims.issueTime.time
        require(claims.expirationTime.time == issued + 60000 && now >= issued && now < issued + 60000)
        require(claims.issuer == "asm-directory-v1" && claims.audience == listOf("asm:directory"))
        require(claims.subject == digest("asm-directory-v1:$owner"))
        require(claims.jwtid != null && claims.jwtid == SignedJWT.parse(signed).jwtClaimsSet.jwtid)
        require(claims.getLongClaim("version") in 1L..claims.getLongClaim("epoch"))
        require(claims.getStringClaim("root").matches(Regex("[a-f0-9]{64}")))
        require(claims.getStringClaim("roster") == digest(rows))
        return "${claims.getLongClaim("epoch")}:${claims.getStringClaim("root")}"
    }
}
