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
      return packet.serialize();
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
        async add(verifiedPackages: Uint8Array[]) {
          const packages = await Promise.all(
            verifiedPackages.map((packet) => KeyPackage.create(packet))
          );
          return client.transaction((ctx) =>
            ctx.addClientsToConversation(id, packages)
          );
        },
        async join(packet: Uint8Array) {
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
