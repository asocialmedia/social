import {
  CipherSuite,
  ClientId,
  ConversationId,
  Credential,
  DeviceId,
  KeyPackage,
  Uuid,
  Welcome,
} from "@wireapp/core-crypto";
import type { MlsTransport } from "@wireapp/core-crypto";

import type { Device } from "./device";

// Compare the exact serialized bytes through an independent authenticated
// channel. CoreCrypto still validates MLS signatures and protocol semantics.
export async function packageFingerprint(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return btoa(String.fromCodePoint(...new Uint8Array(digest)));
}

const suite = CipherSuite.Mls128Dhkemx25519Aes128gcmSha256Ed25519;
export async function groupDevice(
  device: Device,
  userUuid: string,
  deviceId: bigint,
  transport: MlsTransport
) {
  const clientId = await ClientId.create(
    await Uuid.create(userUuid),
    await DeviceId.create(deviceId),
    "asocialmedia.cc"
  );
  const { client } = device;
  await client.transaction((ctx) => ctx.mlsInit(clientId, transport));
  const credentials = await client.getCredentials();
  if (credentials.length > 1) {
    throw new Error("Ambiguous group identity");
  }
  const credential =
    credentials[0] ??
    (await client.transaction(async (ctx) =>
      ctx.addCredential(await Credential.basic(suite, clientId))
    ));
  const stored = await credential.clientId();
  if (!(await stored.equals(clientId))) {
    throw new Error("Unexpected group identity");
  }
  return {
    clientId,
    signatureKeyHash: await credential.publicKeyHash(),
    async issuePackage() {
      const packet = await client.transaction((ctx) =>
        ctx.generateKeyPackage(credential)
      );
      const bytes = await packet.serialize();
      return { bytes, fingerprint: await packageFingerprint(bytes) };
    },
    async room(conversation: string) {
      if (!conversation) {
        throw new Error("Missing conversation");
      }
      const bytes = new TextEncoder().encode(conversation);
      const id = await ConversationId.create(bytes);
      return {
        create() {
          return client.transaction((ctx) =>
            ctx.createConversation(id, credential)
          );
        },
        async add(packets: Uint8Array[], verifiedFingerprints: string[]) {
          if (
            !packets.length ||
            packets.length !== verifiedFingerprints.length ||
            new Set(verifiedFingerprints).size !== packets.length
          ) {
            throw new Error(
              "Missing or duplicate verified package fingerprints"
            );
          }
          const expected = [...verifiedFingerprints];
          const packages = await Promise.all(
            packets.map(async (input, index) => {
              const packet = new Uint8Array(input);
              if ((await packageFingerprint(packet)) !== expected[index]) {
                throw new Error("Unexpected MLS key package");
              }
              return KeyPackage.create(packet);
            })
          );
          return client.transaction((ctx) =>
            ctx.addClientsToConversation(id, packages)
          );
        },
        async join(input: Uint8Array, verifiedFingerprint: string) {
          const packet = new Uint8Array(input);
          if ((await packageFingerprint(packet)) !== verifiedFingerprint) {
            throw new Error("Unexpected MLS welcome");
          }
          const welcome = await Welcome.create(packet);
          return client.transaction(async (ctx) => {
            if (await ctx.conversationExists(id)) {
              throw new Error("Group already joined");
            }
            const joined = await ctx.processWelcomeMessage(welcome);
            const actual = await joined.copyBytes();
            if (
              actual.length !== bytes.length ||
              !actual.every((value, index) => value === bytes[index])
            ) {
              throw new Error("Wrong group welcome");
            }
          });
        },
        remove(members: ClientId[]) {
          return client.transaction((ctx) =>
            ctx.removeClientsFromConversation(id, members)
          );
        },
        rotate() {
          return client.transaction((ctx) => ctx.updateKeyingMaterial(id));
        },
        send(plaintext: Uint8Array) {
          return client.transaction((ctx) => ctx.encryptMessage(id, plaintext));
        },
        receive(envelope: Uint8Array) {
          return client.transaction((ctx) => ctx.decryptMessage(id, envelope));
        },
      };
    },
  };
}
