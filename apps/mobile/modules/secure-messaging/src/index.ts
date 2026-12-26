import { requireOptionalNativeModule } from "expo";
import type { NativeModule } from "expo";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

import { nativeIdentities } from "./identity";
import type { Client } from "./identity";

const moduleClient = __DEV__
  ? requireOptionalNativeModule<NativeModule & Client & { available: boolean }>(
      "SecureMessaging"
    )
  : null;
export const secureMessaging = moduleClient?.available
  ? nativeIdentities(SecureStore, moduleClient, Crypto)
  : null;
