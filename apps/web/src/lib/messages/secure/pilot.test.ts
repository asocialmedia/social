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

test("production requires a deliberate build, one exact room and valid independent directory settings", async () => {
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
