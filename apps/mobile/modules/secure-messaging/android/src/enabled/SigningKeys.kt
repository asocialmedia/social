package expo.modules.securemessaging

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.UUID

object SigningKeys {
    @Synchronized
    fun forget(device: String) {
        require(UUID.fromString(device).toString() == device)
        KeyStore.getInstance("AndroidKeyStore").apply {
            load(null)
            deleteEntry("asm.private.v1.$device")
        }
    }

    @Synchronized
    fun load(device: String, initialize: Boolean = false): DeliverySigner {
        require(UUID.fromString(device).toString() == device)
        val alias = "asm.private.v1.$device"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!store.containsAlias(alias)) {
            check(initialize)
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build()
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
                initialize(spec)
                generateKeyPair()
            }
        }
        val entry = store.getEntry(alias, null) as KeyStore.PrivateKeyEntry
        return DeliverySigner(entry.certificate.publicKey as ECPublicKey, entry.privateKey)
    }
}
