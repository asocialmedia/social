INSERT INTO message_identities ("userId", "publicKey", "encryptedPrivateKey", "masterKeyHash", "salt", "kdfIterations")
VALUES ($1, $2, $3, $4, $5, $6)
