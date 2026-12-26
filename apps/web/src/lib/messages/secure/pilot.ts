import { isUuid } from "@asm/messages";

import { directoryKey } from "./directory";

export async function pilotOrigin(
  room: string,
  env: Readonly<Record<string, string | undefined>>,
  mode: string | undefined,
  pin: string | undefined
) {
  if (
    mode !== "pilot" ||
    !pin ||
    !isUuid(room) ||
    room !== env.ASM_DELIVERY_PILOT_ROOM ||
    !env.APP_URL ||
    !env.ASM_RELAY_TOKEN_FILE ||
    !env.ASM_DIRECTORY_TOKEN_FILE ||
    env.ASM_RELAY_TOKEN_FILE === env.ASM_DIRECTORY_TOKEN_FILE ||
    env.ASM_RELAY_TOKEN !== undefined ||
    env.ASM_DIRECTORY_TOKEN !== undefined ||
    !validPort(env.ASM_RELAY_PORT) ||
    !validPort(env.ASM_DIRECTORY_PORT) ||
    env.ASM_RELAY_PORT === env.ASM_DIRECTORY_PORT
  ) {
    return null;
  }
  try {
    const origin = new URL(env.APP_URL);
    if (
      origin.origin !== env.APP_URL ||
      (origin.protocol !== "https:" &&
        !(origin.protocol === "http:" && origin.hostname === "127.0.0.1"))
    ) {
      return null;
    }
    await directoryKey(pin);
    return origin;
  } catch {
    return null;
  }
}

function validPort(value: string | undefined) {
  return !!value && /^[1-9]\d{0,4}$/u.test(value) && Number(value) <= 65_535;
}

export function configuredPilot(room: string) {
  return pilotOrigin(
    room,
    process.env,
    process.env.NEXT_PUBLIC_SECURE_DELIVERY,
    process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY
  );
}

export function matchesPilotOrigin(request: Request, expected: URL) {
  return (
    request.headers.get("host") === expected.host &&
    request.headers.get("origin") === expected.origin &&
    (request.headers.get("sec-fetch-site") ?? "same-origin") === "same-origin"
  );
}
