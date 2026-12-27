import { isUuid } from "@asm/messages";

import { directoryKey } from "./directory";

export function isCommunityThread(room: string) {
  return /^thread_[a-f0-9]{48}$/u.test(room);
}

function includesRoom(
  room: string,
  env: Readonly<Record<string, string | undefined>>
) {
  if (isCommunityThread(room)) {
    return env.ASM_COMMUNITY_DELIVERY === "private-threads";
  }
  const single = env.ASM_DELIVERY_PILOT_ROOM;
  const list = env.ASM_DELIVERY_PILOT_ROOMS;
  const scope = env.ASM_DELIVERY_SCOPE;
  if (scope !== undefined) {
    return (
      scope === "dm-and-den" &&
      single === undefined &&
      list === undefined &&
      (isUuid(room) || /^c[a-z0-9]{24}$/u.test(room))
    );
  }
  if (!isUuid(room)) {
    return false;
  }
  if (list === undefined) {
    return single === room;
  }
  if (single !== undefined || list.length > 256 * 37 - 1) {
    return false;
  }
  const ids = list.split(",");
  return (
    ids.every(isUuid) && new Set(ids).size === ids.length && ids.includes(room)
  );
}

export async function pilotOrigin(
  room: string,
  env: Readonly<Record<string, string | undefined>>,
  mode: string | undefined,
  pin: string | undefined
) {
  if (
    mode !== "pilot" ||
    !pin ||
    !includesRoom(room, env) ||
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
