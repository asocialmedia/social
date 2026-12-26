import { requireOptionalNativeModule } from "expo";
import type { NativeModule } from "expo";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { nativeIdentities } from "./identity";
import type { Client } from "./identity";

interface Signer {
  verifyDirectory: (
    pin: string,
    token: string,
    signed: string,
    owner: string,
    rows: string
  ) => Promise<string>;
  transfer: (command: string) => Promise<string>;
  thumbprint: (device: string) => Promise<string>;
  sign: (
    actor: string,
    device: string,
    room: string,
    command: string
  ) => Promise<string>;
  signGroup: (
    actor: string,
    device: string,
    room: string,
    command: string,
    group: string
  ) => Promise<string>;
}
const moduleClient = requireOptionalNativeModule<
  NativeModule & Client & Signer & { available: boolean; pilot?: boolean }
>("SecureMessaging");
export const secureMessaging =
  moduleClient?.available && (__DEV__ || moduleClient.pilot === true)
    ? {
        pilot: moduleClient.pilot === true,
        verifyDirectory: (...args: Parameters<Signer["verifyDirectory"]>) =>
          moduleClient.verifyDirectory(...args),
        ...nativeIdentities(SecureStore, moduleClient, Crypto),
        transfer: async (command: object) =>
          JSON.parse(
            await moduleClient.transfer(JSON.stringify(command))
          ) as unknown,
        thumbprint: (device: string) => moduleClient.thumbprint(device),
        sign: (
          actor: string,
          device: string,
          room: string,
          command: string,
          group?: string
        ) =>
          group
            ? moduleClient.signGroup(actor, device, room, command, group)
            : moduleClient.sign(actor, device, room, command),
      }
    : null;

export async function forgetPrivateIdentity(actor: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(actor)) {
    throw new Error("Invalid account");
  }
  if (secureMessaging) {
    await secureMessaging.forget(actor);
    return;
  }
  // A build without the optional bridge may still have an older device key.
  await SecureStore.deleteItemAsync(`asm.private.v1.${actor}`);
}
