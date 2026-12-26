import { base64url } from "jose";
import { z } from "zod";

import { recoverDirect, stage } from "./checkpoint";
import type { Device } from "./device";
import { currentBrowser, existingBrowserHistory } from "./enrollment";
import { attachmentInfo } from "./file-transfer";
import { browserClient, groupDevice } from "./group";
import type { LocalHistory } from "./history";
import { decode, threadActions } from "./private-thread";
import { groupRoom, matchesRoster, roster } from "./roster";
import type { DenMembership, Roster } from "./roster";

const packet = z.strictObject({
  bytes: z.string().min(1),
  fingerprint: z.string(),
});
const invitation = z.strictObject({
  room: z.string(),
  group: roster,
  welcome: packet,
});
const offer = z.strictObject({
  room: z.string(),
  version: z.number(),
  user: z.string(),
  device: z.uuid(),
  packet,
});
const message = z.strictObject({
  format: z.literal("asm-den-text-v1"),
  id: z.uuid(),
  text: z.string().min(1).max(16_384),
  attachment: attachmentInfo.optional(),
});

async function initialize(device: Device, id: string) {
  let welcome: Uint8Array | undefined;
  const manager = await groupDevice(device, id, 1n, {
    async sendCommitBundle(bundle) {
      welcome = await bundle.welcome?.serialize();
    },
    prepareForTransport() {
      throw new Error("History sharing disabled");
    },
  });
  return {
    manager,
    add: (
      room: Awaited<ReturnType<typeof manager.room>>,
      packets: z.infer<typeof packet>[]
    ) =>
      navigator.locks.request(`asm-den-add:${id}`, async () => {
        welcome = undefined;
        await room.add(
          packets.map((p) => base64url.decode(p.bytes)),
          packets.map((p) => p.fingerprint)
        );
        const bytes = welcome;
        if (!bytes) {
          throw new Error("Missing welcome");
        }
        const { packageFingerprint } = await import("./group");
        return {
          bytes: base64url.encode(bytes),
          fingerprint: await packageFingerprint(bytes),
        };
      }),
  };
}
const initialized = new WeakMap<Device, ReturnType<typeof initialize>>();

async function savedMemberships(
  history: LocalHistory,
  actor: string,
  id: string,
  room: string,
  currentVersion?: number
) {
  const scope = ["asm-den-v1", actor, id, room];
  const prefix = `${JSON.stringify(scope).slice(0, -1)},`;
  const archives = new Map<
    string,
    { version: number; groupId?: string; storageKey: string }
  >();
  function remember(storageKey: string, version: number, groupId?: string) {
    const label = groupId ? `${version} · ${groupId}` : String(version);
    archives.set(label, { version, groupId, storageKey });
  }
  for (const storageKey of await history.bindingNames()) {
    if (!storageKey.startsWith(prefix)) {
      continue;
    }
    const match = /^(?<version>\d+)\](?::(?<groupId>[0-9a-f-]{36}))?$/u.exec(
      storageKey.slice(prefix.length)
    );
    if (!match?.groups) {
      continue;
    }
    const version = Number(match.groups.version);
    if (
      Number.isSafeInteger(version) &&
      (currentVersion === undefined ||
        (room.startsWith("thread_")
          ? version !== currentVersion
          : version < currentVersion) ||
        (version === currentVersion && match.groups.groupId))
    ) {
      remember(storageKey, version, match.groups.groupId);
    }
  }
  const earlier = {
    get previousVersions() {
      return [...archives.keys()].toSorted((a, b) =>
        b.localeCompare(a, undefined, { numeric: true })
      );
    },
    async previous(label: string, before?: number) {
      const archived = archives.get(label);
      if (!archived) {
        throw new Error("Unknown membership");
      }
      const value = await history.readBinding(archived.storageKey);
      if (!value) {
        throw new Error("Missing local membership");
      }
      const old = invitation.parse(JSON.parse(value));
      if (
        old.room !== room ||
        old.group.version !== archived.version ||
        (archived.groupId && old.group.id !== archived.groupId) ||
        !old.group.members.some((m) => m.user === actor && m.device === id)
      ) {
        throw new Error("Unrelated history");
      }
      const previousRoom = await groupRoom(room, old.group);
      return {
        lines: await history.latest(previousRoom, before),
        async archive(recipient: string) {
          const { encryptedHistory } = await import("./archive");
          return encryptedHistory(history, previousRoom, recipient);
        },
      };
    },
  };
  return { earlier, remember };
}

export async function departedDenHistory(actor: string, room: string) {
  if (room.startsWith("thread_")) {
    throw new Error("Expected a Den");
  }
  const saved = await existingBrowserHistory(actor);
  if (!saved) {
    return null;
  }
  const { earlier } = await savedMemberships(
    saved.history,
    actor,
    saved.id,
    room
  );
  return earlier;
}

export async function denThread(
  actor: string,
  room: string,
  den: DenMembership,
  replace = false
) {
  const { device, id, delivery, history } = await currentBrowser(actor);
  if (!delivery || !den.members.includes(actor)) {
    throw new Error("Unavailable");
  }
  const pending = initialized.get(device) ?? initialize(device, id);
  initialized.set(device, pending);
  const { manager, add } = await pending;
  const storage = JSON.stringify(["asm-den-v1", actor, id, room, den.version]);
  const { earlier, remember } = await savedMemberships(
    history,
    actor,
    id,
    room,
    den.version
  );
  const owner = actor === den.owner;
  const initial = await history.readBinding(storage);
  let saved = replace ? null : initial;
  let code = "";
  if (!saved) {
    const issued = await manager.issuePackage();
    code = JSON.stringify(
      offer.parse({
        room,
        version: den.version,
        user: actor,
        device: id,
        packet: {
          bytes: base64url.encode(issued.bytes),
          fingerprint: issued.fingerprint,
        },
      })
    );
  }
  const scopedDelivery = delivery;
  const directory = delivery(room);
  async function checkDevices(group: Roster) {
    await Promise.all(
      den.members.map(async (user) => {
        const result = await directory.devices(user);
        const activeIds = new Set(result.devices.map((entry) => entry.device));
        if (
          group.members.some((m) => m.user === user && !activeIds.has(m.device))
        ) {
          throw new Error("Inactive device");
        }
      })
    );
  }
  async function connect(group: Roster) {
    if (
      !matchesRoster(group, den) ||
      !group.members.some((m) => m.user === actor && m.device === id) ||
      new Set(group.members.map((m) => m.device)).size !== group.members.length
    ) {
      throw new Error("Wrong Den");
    }
    const scoped = await groupRoom(room, group);
    const client = scopedDelivery(room, group);
    const session = await manager.room(scoped);
    const expected = await Promise.all(
      group.members.map((m) => browserClient(m.device))
    );
    const { upload, ...actions } = threadActions(client, history, scoped);
    const recover = () => recoverDirect(device, scoped, client.append, history);
    async function sync() {
      if (!saved || (await history.readBinding(storage)) !== saved) {
        throw new Error("Group changed on this browser");
      }
      await recover();
      const existing = await history.latest(scoped);
      const page = await client.read(existing.at(-1)?.sequence ?? 0);
      for (const item of page.items) {
        const index = group.members.findIndex(
          (m) => m.user === item.sender && m.device === item.senderDevice
        );
        if (index === -1 || item.senderDevice === id) {
          throw new Error("Unverified sender");
        }
        // oxlint-disable-next-line no-await-in-loop -- Commit MLS generations in delivery order.
        await session.read(
          decode(item.ciphertext),
          expected[index],
          async (ctx, bytes) => {
            const payload = message.parse(
              JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(bytes)
              )
            );
            if (payload.id !== item.id) {
              throw new Error("Wrong message");
            }
            await stage(
              ctx,
              scoped,
              undefined,
              await history.seal({
                room: scoped,
                id: item.id,
                sender: item.sender,
                senderDevice: item.senderDevice,
                sequence: item.seq,
                peerFingerprint: scoped,
                text: payload.text,
                attachment: payload.attachment,
              })
            );
          }
        );
        // oxlint-disable-next-line no-await-in-loop -- Persist the copy before consuming the next generation.
        await recover();
      }
      return {
        head: page.head,
        more: page.more,
        lines: await history.latest(scoped),
      };
    }
    return {
      session,
      group,
      expected,
      client,
      ...actions,
      refresh: sync,
      async send(text: string, file?: File) {
        const page = await sync();
        if (page.more) {
          throw new Error("Read pending messages");
        }
        const key = crypto.randomUUID();
        const attachment = file ? await upload(file, key) : undefined;
        const payload = message.parse({
          format: "asm-den-text-v1",
          id: key,
          text: text.trim() ? text : file?.name,
          attachment,
        });
        const copy = await history.seal({
          room: scoped,
          id: key,
          sender: actor,
          senderDevice: id,
          sequence: page.head + 1,
          peerFingerprint: scoped,
          text: payload.text,
          attachment,
        });
        await session.write(
          new TextEncoder().encode(JSON.stringify(payload)),
          async (ctx, bytes) => {
            const ciphertext = Array.from(bytes, (b) =>
              b.toString(16).padStart(2, "0")
            ).join("");
            const packets = group.members
              .filter((m) => m.device !== id)
              .map((m) => ({
                recipient: m.user,
                device: m.device,
                ciphertext,
              }));
            const batch = {
              id: key,
              expected: page.head,
              packets,
              files: attachment?.sizes,
            };
            if (JSON.stringify(batch).length > 745_000) {
              throw new Error("Message too large");
            }
            await stage(ctx, scoped, batch, copy);
          }
        );
        await recover();
        return history.latest(scoped);
      },
    };
  }
  let active: Awaited<ReturnType<typeof connect>> | undefined;
  if (saved) {
    const previous = invitation.parse(JSON.parse(saved));
    if (previous.room !== room) {
      throw new Error("Wrong room");
    }
    active = await connect(previous.group);
    await active.session.validate(active.expected);
  }
  function current() {
    if (!active) {
      throw new Error("Not verified");
    }
    return active;
  }
  return {
    code,
    pinned: () => !!active,
    get previousVersions() {
      return earlier.previousVersions;
    },
    previous: earlier.previous,
    get invitation() {
      return owner ? saved : null;
    },
    async verify(input: string) {
      if (
        saved ||
        initial !== (await history.readBinding(storage)) ||
        input.length > 2_000_000
      ) {
        throw new Error("Invalid setup");
      }
      const lines = input.split(/\r?\n/u);
      const parsed = lines.map((line) => JSON.parse(line) as unknown);
      const candidate =
        lines.length === 1 ? invitation.safeParse(parsed[0]) : undefined;
      const invite = candidate?.success ? candidate.data : undefined;
      if (!owner && !invite) {
        throw new Error("Expected an invitation from the Den owner");
      }
      const offers = invite ? [] : offer.array().min(1).max(255).parse(parsed);
      if (
        (invite && invite.room !== room) ||
        offers.some((o) => o.room !== room || o.version !== den.version)
      ) {
        throw new Error("Wrong room");
      }
      const group =
        invite?.group ??
        roster.parse({
          format:
            offers.length + 1 > den.members.length
              ? "asm-den-mls-v2"
              : "asm-den-mls-v1",
          id: crypto.randomUUID(),
          version: den.version,
          owner: actor,
          members: [
            { user: actor, device: id },
            ...offers.map((o) => ({ user: o.user, device: o.device })),
          ],
        });
      const previous = initial
        ? invitation.parse(JSON.parse(initial))
        : undefined;
      if (
        previous?.group.id === group.id ||
        (await history.readBinding(`${storage}:${group.id}`))
      ) {
        throw new Error("Use a fresh invitation");
      }
      const next = await connect(group);
      await next.client.read(0);
      await checkDevices(group);
      if (previous && initial) {
        const key = `${storage}:${previous.group.id}`;
        await history.saveBinding(key, initial);
        remember(key, den.version, previous.group.id);
      }
      let welcome;
      if (invite) {
        ({ welcome } = invite);
        await next.session.join(
          base64url.decode(welcome.bytes),
          welcome.fingerprint,
          next.expected
        );
      } else {
        await next.session.create();
        welcome = await add(
          next.session,
          offers.map((o) => o.packet)
        );
        await next.session.validate(next.expected);
      }
      const value = JSON.stringify({ room, group, welcome });
      await history.saveBinding(storage, value);
      saved = value;
      active = next;
    },
    savedHistory: (before?: number) => current().savedHistory(before),
    async deliveryConsent(
      action: "status" | "approve" | "withdraw",
      membershipSeq: number
    ) {
      const thread = current();
      if (action === "approve") {
        await thread.refresh();
        await thread.session.validate(thread.expected);
        await checkDevices(thread.group);
      }
      return thread.client.deliveryConsent(action, membershipSeq);
    },
    refresh: () => current().refresh(),
    send: (text: string, file?: File) => current().send(text, file),
    search: (...args: Parameters<ReturnType<typeof current>["search"]>) =>
      current().search(...args),
    clearDelivered: () => current().clearDelivered(),
    archive: (recipient: string) => current().archive(recipient),
    download: (...args: Parameters<ReturnType<typeof current>["download"]>) =>
      current().download(...args),
  };
}
