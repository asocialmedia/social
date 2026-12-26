import { withDeliveryBackoff } from "@asm/messages";
import { z } from "zod";

import type { ApiCallOptions } from "@/features/feed/lib/feed-api";
import { withAuthHeaders } from "@/lib/network/auth-headers";

import { UnverifiedSessionError } from "./unverified-session-error";

export { UnverifiedSessionError } from "./unverified-session-error";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/u);
export const browser = z.strictObject({
  device: identifier,
  key: z.string().regex(/^[a-zA-Z0-9_-]{43}$/u),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
});
const pairing = browser.extend({
  owner: identifier,
  format: z.literal("asm-link-device-v1"),
});
export const directory = z.strictObject({ devices: browser.array().max(16) });
export const success = z.strictObject({ ok: z.literal(true) });
export interface LocalDevice {
  actor: string;
  device: string;
  fingerprint: string;
}
interface NativeClient {
  pilot?: boolean;
  verifyDirectory?: (
    pin: string,
    token: string,
    signed: string,
    owner: string,
    rows: string
  ) => Promise<string>;
  open: (actor: string) => Promise<LocalDevice>;
  thumbprint: (device: string) => Promise<string>;
  sign: (
    actor: string,
    device: string,
    room: string,
    command: string,
    group?: string
  ) => Promise<string>;
}

export class RejectedBatchError extends Error {
  override name = "RejectedBatchError";
}

const coordinate = z.string().regex(/^[a-zA-Z0-9_-]{43}$/u);
const publicPin = z.strictObject({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: coordinate,
  y: coordinate,
});

export function pilotEndpoint(apiBase: string) {
  const pin = process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
  if (!pin || apiBase !== process.env.EXPO_PUBLIC_API_URL) {
    return false;
  }
  try {
    const url = new URL(apiBase);
    return (
      url.protocol === "https:" &&
      url.origin === apiBase &&
      publicPin.safeParse(JSON.parse(pin)).success
    );
  } catch {
    return false;
  }
}

export async function nativeEnrollment(
  client: NativeClient,
  actor: string,
  room: string,
  options: Omit<ApiCallOptions, "baseFetch"> & {
    baseFetch?: typeof fetch | typeof import("expo/fetch").fetch;
  },
  expectedDevice?: string
) {
  identifier.parse(actor);
  identifier.parse(room);
  const origin = new URL(options.apiBase);
  const allowed = client.pilot
    ? pilotEndpoint(options.apiBase) && !!client.verifyDirectory
    : origin.origin === options.apiBase &&
      ["localhost", "127.0.0.1", "10.0.2.2"].includes(origin.hostname) &&
      ["http:", "https:"].includes(origin.protocol);
  if (!options.cookie || !allowed) {
    throw new Error("Authenticated private delivery origin required");
  }
  const pin = process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
  const current = await client.open(actor);
  if (
    current.actor !== actor ||
    (expectedDevice && expectedDevice !== current.device)
  ) {
    throw new Error("Account changed");
  }
  const { device, fingerprint } = current;
  const key = await client.thumbprint(device);
  const code = JSON.stringify(
    pairing.parse({
      format: "asm-link-device-v1",
      owner: actor,
      device,
      key,
      fingerprint,
    })
  );
  let checkpoint: string | undefined;
  const request = async (command: object, group?: object) => {
    const signed = await client.sign(
      actor,
      device,
      room,
      JSON.stringify(command),
      group ? JSON.stringify(group) : undefined
    );
    const transport = options.baseFetch ?? fetch;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await withDeliveryBackoff<
        Awaited<ReturnType<typeof transport>>
      >(() =>
        transport(
          `${origin.origin}/api/messages/conversations/${room}/secure`,
          {
            method: "POST",
            headers: withAuthHeaders(
              { "Content-Type": "application/json", Origin: origin.origin },
              options.cookie
            ),
            body: JSON.stringify(signed),
            signal: controller.signal,
            redirect: "error",
          }
        )
      );
      if (!response.ok) {
        if (response.status === 401) {
          throw new UnverifiedSessionError("Session verification failed");
        }
        if (response.status === 412) {
          throw new RejectedBatchError("Delivery rejected");
        }
        if (response.status === 403) {
          return null;
        }
        throw new Error("Device request failed");
      }
      const result: unknown = await response.json();
      if ("op" in command && command.op === "devices") {
        const token = response.headers.get("x-asm-directory");
        if (pin !== undefined || token !== null) {
          const { owner } = z.object({ owner: identifier }).parse(command);
          const { devices } = directory.parse(result);
          const rows = devices
            .toSorted((a, b) =>
              a.device < b.device ? -1 : Number(a.device > b.device)
            )
            .map((row) => [row.device, row.key, row.fingerprint]);
          if (
            !pin ||
            !token ||
            new Set(rows.map((row) => row[0])).size !== rows.length
          ) {
            throw new Error("Device directory mismatch");
          }
          const verified = await client.verifyDirectory?.(
            pin,
            token,
            signed,
            owner,
            JSON.stringify(rows)
          );
          if (
            typeof verified !== "string" ||
            !/^[1-9]\d{0,18}:[0-9a-f]{64}$/u.test(verified)
          ) {
            throw new Error("Device directory mismatch");
          }
          if (owner === actor) {
            checkpoint = verified;
          }
        }
      }
      return result;
    } finally {
      clearTimeout(timeout);
    }
  };
  async function list() {
    const { devices } = directory.parse(
      await request({ op: "devices", owner: actor })
    );
    if (
      !devices.some(
        (m) =>
          m.device === device && m.key === key && m.fingerprint === fingerprint
      )
    ) {
      throw new Error("Unrecognized device");
    }
    return devices;
  }
  async function refresh() {
    const response = await request({ op: "enroll", fingerprint });
    if (response === null) {
      return null;
    }
    success.parse(response);
    return list();
  }
  return {
    code,
    get checkpoint() {
      return checkpoint;
    },
    current,
    room,
    request,
    device,
    refresh,
    async approve(input: string) {
      if (input.length > 1024) {
        throw new Error("Invalid pairing code");
      }
      const target = pairing.parse(JSON.parse(input));
      if (target.owner !== actor || target.device === device) {
        throw new Error("Wrong account or device");
      }
      success.parse(
        await request({
          op: "approve",
          device: target.device,
          key: target.key,
          fingerprint: target.fingerprint,
        })
      );
    },
    async revoke(target: string) {
      if (!target || target === device) {
        throw new Error("Select another device");
      }
      success.parse(
        await request({ op: "revoke", device: identifier.parse(target) })
      );
      return list();
    },
  };
}
