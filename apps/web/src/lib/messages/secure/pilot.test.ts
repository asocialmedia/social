import { expect, test } from "bun:test";

import { createSigningKey } from "./device-proof";
import { matchesPilotOrigin, pilotOrigin } from "./pilot";

const room = crypto.randomUUID();
const env = {
  APP_URL: "https://pilot.example.test",
  ASM_DELIVERY_PILOT_ROOM: room,
  ASM_RELAY_PORT: "9781",
  ASM_DIRECTORY_PORT: "9782",
  ASM_RELAY_TOKEN_FILE: "/run/secrets/relay",
  ASM_DIRECTORY_TOKEN_FILE: "/run/secrets/directory",
};

test("production requires a deliberate build, exact room IDs and valid independent directory settings", async () => {
  const keys = await createSigningKey();
  const { x, y, kty, crv } = await crypto.subtle.exportKey(
    "jwk",
    keys.publicKey
  );
  const pin = JSON.stringify({ x, y, kty, crv });
  const origin = await pilotOrigin(room, env, "pilot", pin);
  expect(origin?.origin).toBe(env.APP_URL);
  const rejected = await Promise.all([
    pilotOrigin(room, env, undefined, pin),
    pilotOrigin(room, env, "1", pin),
    pilotOrigin(crypto.randomUUID(), env, "pilot", pin),
    pilotOrigin(room, env, "pilot", undefined),
    pilotOrigin(room, env, "pilot", "{}"),
    pilotOrigin(
      room,
      env,
      "pilot",
      JSON.stringify({ x, y, kty, crv, d: "private" })
    ),
    ...[
      { APP_URL: "http://pilot.example.test" },
      { APP_URL: "https://pilot.example.test/path" },
      { APP_URL: "https://test@pilot.example.test" },
      { ASM_DELIVERY_PILOT_ROOM: "*" },
      { ASM_RELAY_TOKEN: "invalid" },
      { ASM_DIRECTORY_TOKEN: "invalid" },
      { ASM_DIRECTORY_TOKEN_FILE: env.ASM_RELAY_TOKEN_FILE },
      { ASM_RELAY_PORT: "65536" },
      { ASM_DIRECTORY_PORT: env.ASM_RELAY_PORT },
      { ASM_DIRECTORY_PORT: undefined },
    ].map((overrides) =>
      pilotOrigin(room, { ...env, ...overrides }, "pilot", pin)
    ),
  ]);
  expect(rejected.every((result) => result === null)).toBe(true);
});

test("pilot requires the canonical host and origin even behind a proxy", () => {
  const expected = new URL(env.APP_URL);
  const matches = (headers: Record<string, string>) =>
    matchesPilotOrigin(
      new Request("http://127.0.0.1:3000/api", {
        headers: {
          host: expected.host,
          origin: expected.origin,
          "x-forwarded-host": expected.host,
          ...headers,
        },
      }),
      expected
    );
  expect(matches({})).toBe(true);
  expect(matches({ host: "attacker.invalid" })).toBe(false);
  expect(matches({ origin: "https://attacker.invalid" })).toBe(false);
  expect(matches({ origin: "null" })).toBe(false);
  expect(matches({ "sec-fetch-site": "cross-site" })).toBe(false);
});

test("an explicit list retains the first room and rejects the entire list on configuration errors", async () => {
  const keys = await createSigningKey();
  const { x, y, kty, crv } = await crypto.subtle.exportKey(
    "jwk",
    keys.publicKey
  );
  const pin = JSON.stringify({ x, y, kty, crv });
  const second = crypto.randomUUID();
  const list = [room, second].join(",");
  const check = (target: string, value: string, single?: string) =>
    pilotOrigin(
      target,
      {
        ...env,
        ASM_DELIVERY_PILOT_ROOM: single,
        ASM_DELIVERY_PILOT_ROOMS: value,
      },
      "pilot",
      pin
    );
  expect(await check(room, list)).toEqual(new URL(env.APP_URL));
  expect(await check(second, list)).toEqual(new URL(env.APP_URL));
  const rejected = await Promise.all([
    check(crypto.randomUUID(), list),
    check(room, list, room),
    ...[
      "",
      `${room},`,
      `${room},*`,
      `${room},${room}`,
      `${room}, ${second}`,
      [room, ...Array.from({ length: 256 }, () => crypto.randomUUID())].join(
        ","
      ),
    ].map((value) => check(room, value)),
  ]);
  expect(rejected.every((origin) => origin === null)).toBe(true);
});

test("DM and Den opt-in requires an explicit exclusive scope and the same production safeguards", async () => {
  const keys = await createSigningKey();
  const { x, y, kty, crv } = await crypto.subtle.exportKey(
    "jwk",
    keys.publicKey
  );
  const pin = JSON.stringify({ x, y, kty, crv });
  const settings = {
    ...env,
    ASM_DELIVERY_PILOT_ROOM: undefined,
    ASM_DELIVERY_SCOPE: "dm-and-den",
  };
  const second = crypto.randomUUID();
  expect(await pilotOrigin(room, settings, "pilot", pin)).toEqual(
    new URL(env.APP_URL)
  );
  expect(await pilotOrigin(second, settings, "pilot", pin)).toEqual(
    new URL(env.APP_URL)
  );
  const legacy = `c${"a1".repeat(12)}`;
  expect(await pilotOrigin(legacy, settings, "pilot", pin)).toEqual(
    new URL(env.APP_URL)
  );
  const rejected = await Promise.all([
    pilotOrigin(legacy.slice(1), settings, "pilot", pin),
    pilotOrigin(legacy.toUpperCase(), settings, "pilot", pin),
    pilotOrigin(`${legacy}a`, settings, "pilot", pin),
    pilotOrigin(
      legacy,
      { ...env, ASM_DELIVERY_PILOT_ROOM: legacy },
      "pilot",
      pin
    ),
    pilotOrigin("community", settings, "pilot", pin),
    pilotOrigin(second, settings, undefined, pin),
    pilotOrigin(second, settings, "pilot", undefined),
    ...[
      { ASM_DELIVERY_PILOT_ROOM: room },
      { ASM_DELIVERY_PILOT_ROOMS: room },
      { ASM_DELIVERY_SCOPE: undefined },
      { ASM_DELIVERY_SCOPE: "*" },
      { ASM_DELIVERY_SCOPE: "dm-and-den " },
      { ASM_DIRECTORY_TOKEN_FILE: undefined },
      { APP_URL: "http://example.test" },
    ].map((overrides) =>
      pilotOrigin(room, { ...settings, ...overrides }, "pilot", pin)
    ),
  ]);
  expect(rejected.every((origin) => origin === null)).toBe(true);
});

test("private community threads require their own scope and a canonical thread id", async () => {
  const keys = await createSigningKey();
  const { x, y, kty, crv } = await crypto.subtle.exportKey(
    "jwk",
    keys.publicKey
  );
  const pin = JSON.stringify({ x, y, kty, crv });
  const thread = `thread_${"a".repeat(48)}`;
  const common = { ...env, ASM_DELIVERY_PILOT_ROOM: undefined };
  const enabled = { ...common, ASM_COMMUNITY_DELIVERY: "private-threads" };
  expect(await pilotOrigin(thread, enabled, "pilot", pin)).toEqual(
    new URL(env.APP_URL)
  );
  const rejected = await Promise.all([
    pilotOrigin(
      thread,
      { ...common, ASM_DELIVERY_SCOPE: "dm-and-den" },
      "pilot",
      pin
    ),
    pilotOrigin(
      thread,
      { ...common, ASM_DELIVERY_PILOT_ROOM: thread },
      "pilot",
      pin
    ),
    pilotOrigin(
      thread,
      { ...common, ASM_COMMUNITY_DELIVERY: "true" },
      "pilot",
      pin
    ),
    pilotOrigin(thread, enabled, "1", pin),
    pilotOrigin(thread, enabled, "pilot", undefined),
    pilotOrigin(room, enabled, "pilot", pin),
    pilotOrigin(`${thread}0`, enabled, "pilot", pin),
    pilotOrigin(thread.toUpperCase(), enabled, "pilot", pin),
  ]);
  expect(rejected.every((value) => value === null)).toBe(true);
});
