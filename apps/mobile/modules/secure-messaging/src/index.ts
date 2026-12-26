import { requireOptionalNativeModule } from "expo";
import type { NativeModule } from "expo";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { nativeIdentities } from "./identity";
import type { Client } from "./identity";

interface Signer {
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
const moduleClient = __DEV__
  ? requireOptionalNativeModule<
      NativeModule & Client & Signer & { available: boolean }
    >("SecureMessaging")
  : null;
export const secureMessaging = moduleClient?.available
  ? {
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
