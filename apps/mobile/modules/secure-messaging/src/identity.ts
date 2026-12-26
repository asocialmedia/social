import { z } from "zod";

const account = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const record = z.strictObject({
  actor: account,
  device: z.uuid(),
  secret: z.array(z.number().int().min(0).max(255)).length(32),
  fingerprint: fingerprint.nullable(),
});

interface Storage {
  deleteItemAsync: (key: string) => Promise<void>;
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
}

export interface Client {
  forget?: (device: string, key: Uint8Array, expected: string) => Promise<void>;
  identity: (
    device: string,
    key: Uint8Array,
    expected: string | null
  ) => Promise<string>;
  prekey: (
    device: string,
    key: Uint8Array,
    expected: string
  ) => Promise<Uint8Array>;
  mailbox: (
    device: string,
    key: Uint8Array,
    expected: string,
    room: string,
    command: string
  ) => Promise<string>;
}

export function nativeIdentities(
  storage: Storage,
  client: Client,
  entropy: {
    randomUUID: () => string;
    getRandomBytesAsync: (size: number) => Promise<Uint8Array>;
  }
) {
  async function read(actor: string) {
    const raw = await storage.getItemAsync(
      `asm.private.v1.${account.parse(actor)}`
    );
    if (raw === null) {
      return null;
    }
    const value = record.safeParse(JSON.parse(raw));
    if (!value.success || value.data.actor !== actor) {
      throw new Error("Invalid saved device");
    }
    return value.data;
  }
  async function save(value: z.infer<typeof record>) {
    const data = record.parse(value);
    await storage.setItemAsync(
      `asm.private.v1.${data.actor}`,
      JSON.stringify(data)
    );
    const check = await read(data.actor);
    if (JSON.stringify(data) !== JSON.stringify(check)) {
      throw new Error("Device storage unavailable");
    }
  }
  async function open(actor: string) {
    let state = await read(actor);
    if (!state) {
      const bytes = await entropy.getRandomBytesAsync(32);
      state = {
        actor,
        device: entropy.randomUUID(),
        secret: [...bytes],
        fingerprint: null,
      };
      bytes.fill(0);
      // Write the handle before asking the native database to create an identity.
      await save(state);
    }
    const { device } = state;
    const key = Uint8Array.from(state.secret);
    const expected = state.fingerprint;
    try {
      const actual = fingerprint.parse(
        await client.identity(device, key, expected)
      );
      if (expected !== null && expected !== actual) {
        throw new Error("Device changed");
      }
      if (expected === null) {
        await save({ ...state, fingerprint: actual });
      }
      return { actor, device, fingerprint: actual };
    } finally {
      key.fill(0);
      state.secret.fill(0);
    }
  }
  type Identity = Awaited<ReturnType<typeof open>>;
  const removed = new Set<string>();
  const pending = new Map<string, Promise<Identity>>();
  async function access<T>(
    identity: Identity,
    action: (key: Uint8Array) => Promise<T>
  ) {
    if (removed.has(identity.actor)) {
      throw new Error("Device unavailable");
    }
    const value = await read(identity.actor);
    if (
      !value ||
      value.device !== identity.device ||
      value.fingerprint !== identity.fingerprint
    ) {
      throw new Error("Device unavailable");
    }
    const key = Uint8Array.from(value.secret);
    value.secret.fill(0);
    try {
      return await action(key);
    } finally {
      key.fill(0);
    }
  }
  return {
    async existing(actor: string): Promise<Identity | null> {
      const state = await read(actor);
      if (!state) {
        return null;
      }
      state.secret.fill(0);
      if (!state.fingerprint || removed.has(actor)) {
        return null;
      }
      return { actor, device: state.device, fingerprint: state.fingerprint };
    },
    async forget(actor: string) {
      account.parse(actor);
      removed.add(actor);
      // An in-flight first enrollment may still be writing its fingerprint.
      await pending.get(actor)?.catch(() => null);
      try {
        const state = await read(actor);
        if (state) {
          const key = Uint8Array.from(state.secret);
          state.secret.fill(0);
          try {
            if (state.fingerprint) {
              await client.forget?.(state.device, key, state.fingerprint);
            }
          } finally {
            key.fill(0);
          }
        }
      } finally {
        await storage.deleteItemAsync(`asm.private.v1.${actor}`);
      }
    },
    async open(actor: string) {
      if (removed.has(actor)) {
        throw new Error("Device unavailable");
      }
      const existing = pending.get(actor);
      if (existing) {
        return existing;
      }
      const task = open(actor);
      pending.set(actor, task);
      try {
        return await task;
      } finally {
        pending.delete(actor);
      }
    },
    prekey: (id: Identity) =>
      access(id, (key) => client.prekey(id.device, key, id.fingerprint)),
    mailbox: (id: Identity, room: string, command: object) =>
      access(
        id,
        async (key) =>
          JSON.parse(
            await client.mailbox(
              id.device,
              key,
              id.fingerprint,
              room,
              JSON.stringify(command)
            )
          ) as unknown
      ),
  };
}
