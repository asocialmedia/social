import { expect, test } from "bun:test";

import { nativeEnrollment, UnverifiedSessionError } from "./native-enrollment";

const local = {
  device: "phone",
  fingerprint: "ab".repeat(32),
  key: "k".repeat(43),
};
function setup(proof?: string, base = "http://localhost:3000") {
  let allowed = false;
  let substituted = false;
  const requests: unknown[] = [];
  const client = {
    open: (actor: string) => Promise.resolve({ actor, ...local }),
    thumbprint: () => Promise.resolve(local.key),
    sign: (actor: string, device: string, room: string, command: string) => {
      expect([actor, device, room]).toEqual(["alice", "phone", "room"]);
      requests.push(JSON.parse(command));
      return Promise.resolve("signed-command");
    },
  };
  const transport = (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe(
      `${base}/api/messages/conversations/room/secure`
    );
    expect(init?.body).toBe(JSON.stringify("signed-command"));
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("origin")).toBe(base);
    expect(new Headers(init?.headers).get("cookie")).toBe("session_token=test");
    if (!allowed) {
      return new Response(null, { status: 403 });
    }
    const command = requests.at(-1);
    if (
      command &&
      typeof command === "object" &&
      "op" in command &&
      command.op === "devices"
    ) {
      return Response.json(
        {
          devices: [
            { ...local, key: substituted ? "s".repeat(43) : local.key },
          ],
        },
        { headers: proof ? { "x-asm-directory": proof } : {} }
      );
    }
    return Response.json({ ok: true });
  };
  const options = {
    apiBase: base,
    cookie: "session_token=test",
    baseFetch: Object.assign(
      (...args: Parameters<typeof transport>) =>
        Promise.resolve(transport(...args)),
      { preconnect: fetch.preconnect }
    ),
  };
  return {
    options,
    requests,
    client,
    allow: () => {
      allowed = true;
    },
    substitute: () => {
      substituted = true;
    },
  };
}

test("native enrollment sends only signed commands and validates the linked signing key", async () => {
  const state = setup();
  const session = await nativeEnrollment(
    state.client,
    "alice",
    "room",
    state.options
  );
  expect(await session.refresh()).toBeNull();
  expect(JSON.parse(session.code)).toEqual({
    ...local,
    owner: "alice",
    format: "asm-link-device-v1",
  });
  state.allow();
  expect(await session.refresh()).toEqual([local]);
  await expect(session.approve(session.code)).rejects.toThrow();
  await expect(
    session.approve(
      JSON.stringify({
        ...JSON.parse(session.code),
        owner: "other",
        device: "desktop",
      })
    )
  ).rejects.toThrow();
  await expect(session.revoke("phone")).rejects.toThrow();
  expect(state.requests).toHaveLength(3);
  await session.approve(
    JSON.stringify({ ...JSON.parse(session.code), device: "desktop" })
  );
  expect(state.requests.at(-1)).toEqual({
    op: "approve",
    device: "desktop",
    key: local.key,
    fingerprint: local.fingerprint,
  });
  await session.revoke("desktop");
  expect(state.requests.at(-2)).toEqual({ op: "revoke", device: "desktop" });
  state.substitute();
  await expect(session.refresh()).rejects.toThrow();
});
test("development enrollment requires a local origin, cookie and stable device", async () => {
  const { client, options, requests } = setup();
  await expect(
    nativeEnrollment(client, "alice", "room", {
      ...options,
      apiBase: "https://example.org",
    })
  ).rejects.toThrow();
  await expect(
    nativeEnrollment(client, "alice", "room", { ...options, cookie: "" })
  ).rejects.toThrow();
  await expect(
    nativeEnrollment(client, "alice", "room", options, "lost")
  ).rejects.toThrow();
  expect(requests).toHaveLength(0);
});

test("401 stops enrollment without treating the phone as unregistered", async () => {
  const { client, options, requests } = setup();
  const session = await nativeEnrollment(client, "alice", "room", {
    ...options,
    baseFetch: Object.assign(
      () => Promise.resolve(new Response(null, { status: 401 })),
      { preconnect: fetch.preconnect }
    ),
  });
  await expect(session.refresh()).rejects.toBeInstanceOf(
    UnverifiedSessionError
  );
  expect(requests).toHaveLength(1);
});

test("a session burst limit retries the identical signed command within its original deadline", async () => {
  const { client, options, requests } = setup();
  const bodies: unknown[] = [];
  const signals: unknown[] = [];
  const session = await nativeEnrollment(client, "alice", "room", {
    ...options,
    baseFetch: Object.assign(
      (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(init?.body);
        signals.push(init?.signal);
        return Promise.resolve(
          bodies.length === 1
            ? new Response(null, {
                status: 429,
                headers: { "retry-after": "1" },
              })
            : Response.json({ ok: true })
        );
      },
      { preconnect: fetch.preconnect }
    ),
  });
  expect(await session.request({ op: "devices", owner: "alice" })).toEqual({
    ok: true,
  });
  expect(requests).toHaveLength(1);
  expect(bodies).toEqual([
    JSON.stringify("signed-command"),
    JSON.stringify("signed-command"),
  ]);
  expect(signals[0]).toBeDefined();
  expect(signals[1]).toBe(signals[0]);
});

test("pinned lookups require the native verifier and bind the outbound command", async () => {
  const before = process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
  try {
    process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY = "pin";
    const state = setup("evidence");
    state.allow();
    const missing = await nativeEnrollment(
      state.client,
      "alice",
      "room",
      state.options
    );
    await expect(missing.refresh()).rejects.toThrow(
      "Device directory mismatch"
    );
    const client = {
      ...state.client,
      verifyDirectory: (...args: string[]) => {
        expect(args).toEqual([
          "pin",
          "evidence",
          "signed-command",
          "alice",
          JSON.stringify([[local.device, local.key, local.fingerprint]]),
        ]);
        return Promise.resolve(`7:${"a".repeat(64)}`);
      },
    };
    const valid = await nativeEnrollment(
      client,
      "alice",
      "room",
      state.options
    );
    expect(await valid.refresh()).toEqual([local]);
    expect(valid.checkpoint).toBe(`7:${"a".repeat(64)}`);
    const stripped = setup();
    stripped.allow();
    const session = await nativeEnrollment(
      { ...stripped.client, verifyDirectory: client.verifyDirectory },
      "alice",
      "room",
      stripped.options
    );
    await expect(session.refresh()).rejects.toThrow(
      "Device directory mismatch"
    );
  } finally {
    if (before === undefined) {
      delete process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
    } else {
      process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY = before;
    }
  }
});

test("release enrollment uses only its configured HTTPS host and verifies the pinned directory", async () => {
  const oldPin = process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
  const oldBase = process.env.EXPO_PUBLIC_API_URL;
  const base = "https://private.example.test";
  const state = setup("evidence", base);
  const pin = JSON.stringify({
    kty: "EC",
    crv: "P-256",
    x: "a".repeat(43),
    y: "b".repeat(43),
  });
  const verified = `11:${"a".repeat(64)}`;
  const client = {
    ...state.client,
    pilot: true,
    verifyDirectory: (key: string, proof: string) => {
      expect(key).toBe(pin);
      expect(proof).toBe("evidence");
      return Promise.resolve(verified);
    },
  };
  const open = (apiBase: string) =>
    nativeEnrollment(client, "alice", "room", { ...state.options, apiBase });
  try {
    process.env.EXPO_PUBLIC_API_URL = base;
    delete process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
    await expect(open(base)).rejects.toThrow();
    process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY = "{}";
    await expect(open(base)).rejects.toThrow();
    process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY = pin;
    await expect(
      open("https://private.example.test.evil.test")
    ).rejects.toThrow();
    await expect(open("http://localhost:3000")).rejects.toThrow();
    await expect(
      nativeEnrollment(
        { ...state.client, pilot: true },
        "alice",
        "room",
        state.options
      )
    ).rejects.toThrow();
    process.env.EXPO_PUBLIC_API_URL = "http://private.example.test";
    await expect(open("http://private.example.test")).rejects.toThrow();
    expect(state.requests).toHaveLength(0);
    process.env.EXPO_PUBLIC_API_URL = base;
    state.allow();
    const session = await open(base);
    expect(await session.refresh()).toEqual([local]);
    expect(session.checkpoint).toBe(verified);
  } finally {
    if (oldPin === undefined) {
      delete process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY;
    } else {
      process.env.EXPO_PUBLIC_ASM_DIRECTORY_KEY = oldPin;
    }
    if (oldBase === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = oldBase;
    }
  }
});
