import { z } from "zod";

import { directory, identifier } from "./native-enrollment";
import {
  ChangedDeviceError,
  localTextHistory,
  nativeConversation,
} from "./native-thread";
import type { Client, Enrollment, Store } from "./native-thread";

const packet = z.strictObject({
  bytes: z
    .string()
    .min(1)
    .max(2_000_000)
    .regex(/^[a-zA-Z0-9_-]+$/u),
  fingerprint: z.string().regex(/^[A-Za-z0-9+/]{43}=$/u),
});
const version = z.number().int().nonnegative();
const offer = z.strictObject({
  room: identifier,
  version,
  user: identifier,
  device: z.uuid(),
  packet,
});
const member = z.strictObject({ user: identifier, device: z.uuid() });
const roster = z.strictObject({
  format: z.enum(["asm-den-mls-v1", "asm-den-mls-v2"]),
  id: z.uuid(),
  version,
  owner: identifier,
  members: member.array().min(2).max(256),
});
const invitation = z.strictObject({
  room: identifier,
  group: roster,
  welcome: packet,
});
const saved = z.strictObject({ active: invitation, previous: roster.array() });
type Group = z.infer<typeof roster>;
export interface Membership {
  owner: string;
  version: number;
  members: string[];
}

export async function nativeDen(
  client: Client,
  session: Enrollment,
  den: Membership,
  store: Store,
  uuid: () => string
) {
  const { current, request, room } = session;
  const { actor, device } = current;
  const users = new Set(den.members);
  if (
    users.size < 2 ||
    !users.has(den.owner) ||
    !users.has(actor) ||
    users.size !== den.members.length
  ) {
    throw new Error("Invalid Den membership");
  }
  const owner = actor === den.owner;
  const key = ["asm.den.v1", actor, device, room].join(".");
  const raw = await store.getItemAsync(key);
  const prior = raw ? saved.parse(JSON.parse(raw)) : undefined;
  if (
    prior &&
    (prior.active.room !== room || prior.active.group.version > den.version)
  ) {
    throw new Error("Stale Den");
  }
  const previous = prior ? [...prior.previous, prior.active.group] : [];
  const active =
    prior?.active.group.version === den.version ? prior.active : undefined;
  const mailbox = (input: object) => client.mailbox(current, room, input);
  function validate(group: Group) {
    if (
      group.owner !== den.owner ||
      group.version !== den.version ||
      !group.members.some((m) => m.device === device && m.user === actor) ||
      new Set(group.members.map((m) => m.device)).size !==
        group.members.length ||
      group.members.some((m) => !users.has(m.user))
    ) {
      throw new Error("Invalid roster");
    }
    for (const user of users) {
      const count = group.members.filter((m) => m.user === user).length;
      if (!count || count > (group.format === "asm-den-mls-v1" ? 1 : 16)) {
        throw new Error("Invalid devices");
      }
    }
  }
  async function unchanged() {
    if ((await store.getItemAsync(key)) !== raw) {
      throw new ChangedDeviceError("Membership changed");
    }
  }
  async function setupCode() {
    const value = packet.parse(await mailbox({ op: "offer" }));
    return JSON.stringify(
      offer.parse({
        room,
        user: actor,
        device,
        version: den.version,
        packet: value,
      })
    );
  }
  async function checkDevices(group: Group) {
    for (const user of users) {
      const listed = directory.parse(
        // oxlint-disable-next-line no-await-in-loop -- Stop at the first inactive roster member.
        await request({ op: "devices", owner: user })
      );
      const devices = new Set(listed.devices.map((d) => d.device));
      if (
        group.members.some((m) => m.user === user && !devices.has(m.device))
      ) {
        throw new ChangedDeviceError("Inactive device");
      }
    }
  }
  function thread(group: Group) {
    return nativeConversation(
      client,
      session,
      uuid,
      async (approving) => {
        await unchanged();
        validate(group);
        if (approving) {
          await checkDevices(group);
          await unchanged();
        }
        return group.members
          .filter((m) => m.device !== device)
          .map((m) => ({ owner: m.user, device: m.device }));
      },
      undefined,
      group
    );
  }
  function currentThread() {
    if (!active) {
      throw new Error("Verify the group first");
    }
    return thread(active.group);
  }
  async function verify(input: string) {
    if (input.length > 2_000_000) {
      throw new Error("Invalid invitation");
    }
    await unchanged();
    const lines = input
      .trim()
      .split(/\r?\n/u)
      .map((line) => JSON.parse(line) as unknown);
    const candidate =
      lines.length === 1 ? invitation.safeParse(lines[0]) : undefined;
    const invite = candidate?.success ? candidate.data : undefined;
    if (!invite && !owner) {
      throw new Error("Only the owner may create a group");
    }
    const offers = invite ? [] : offer.array().min(1).max(255).parse(lines);
    if (
      (invite && invite.room !== room) ||
      offers.some((o) => o.room !== room || o.version !== den.version)
    ) {
      throw new Error("Wrong Den");
    }
    const group =
      invite?.group ??
      roster.parse({
        format:
          offers.length + 1 > users.size ? "asm-den-mls-v2" : "asm-den-mls-v1",
        id: uuid(),
        version: den.version,
        owner: actor,
        members: [
          { user: actor, device },
          ...offers.map((o) => ({ user: o.user, device: o.device })),
        ],
      });
    validate(group);
    if (previous.some((p) => p.id === group.id)) {
      throw new Error("Reused invitation");
    }
    if (active) {
      const old = await mailbox({ op: "read", group: active.group });
      if (!old || typeof old !== "object" || "batch" in old) {
        throw new Error("Refresh pending delivery first");
      }
    }
    z.object({ head: version }).parse(
      await request({ op: "read", device, after: 0 }, group)
    );
    await checkDevices(group);
    await unchanged();
    let welcome;
    if (invite) {
      ({ welcome } = invite);
      z.literal(true).parse(await mailbox({ op: "join", group, welcome }));
    } else {
      welcome = packet.parse(
        await mailbox({
          op: "create",
          group,
          packages: offers.map((o) => o.packet),
        })
      );
    }
    await unchanged();
    const value = JSON.stringify(
      saved.parse({ active: { room, group, welcome }, previous })
    );
    await store.setItemAsync(key, value);
    if ((await store.getItemAsync(key)) !== value) {
      throw new Error("Group storage unavailable");
    }
  }
  const archived = active ? (prior?.previous ?? []) : previous;
  function archivedThread(id: string) {
    const group = archived.find((g) => g.id === id);
    if (
      !group ||
      !group.members.some((m) => m.user === actor && m.device === device)
    ) {
      throw new Error("Unknown archive");
    }
    return thread(group);
  }
  return {
    owner,
    setupCode,
    verify,
    currentThread,
    active: !!active,
    invitation: active && owner ? JSON.stringify(active) : undefined,
    previous: archived.map((g) => g.id),
    savedHistory(id: string, before?: number) {
      return archivedThread(id).savedHistory(before);
    },
    history(id: string) {
      return archivedThread(id).history();
    },
    exportPrevious(id: string, recipient: string, destination: string) {
      return archivedThread(id).exportHistory(recipient, destination);
    },
  };
}

// A previous member can open the last verified group and earlier replacements.
// Accept only local capabilities. This path cannot create an identity or send.
export async function savedDenGroups(
  client: Pick<Client, "mailbox"> & {
    existing: (actor: string) => Promise<Enrollment["current"] | null>;
  },
  store: Pick<Store, "getItemAsync">,
  actor: string,
  room: string
) {
  identifier.parse(actor);
  identifier.parse(room);
  const current = await client.existing(actor);
  if (!current || current.actor !== actor) {
    return [];
  }
  const { device } = current;
  const raw = await store.getItemAsync(
    ["asm.den.v1", actor, device, room].join(".")
  );
  if (!raw) {
    return [];
  }
  const prior = saved.parse(JSON.parse(raw));
  if (prior.active.room !== room) {
    throw new Error("Wrong Den");
  }
  return [prior.active.group, ...prior.previous.toReversed()]
    .filter((group) =>
      group.members.some((m) => m.device === device && m.user === actor)
    )
    .map((group) => ({
      id: group.id,
      ...localTextHistory((command) =>
        client.mailbox(current, room, { ...command, group })
      ),
    }));
}
