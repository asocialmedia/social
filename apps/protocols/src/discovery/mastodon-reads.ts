import {
  concurrentPublicRead,
  mastodonLocalId,
} from "@asm/protocols/discovery";
import type { MastodonInstance } from "@asm/protocols/discovery";
import { z } from "zod";

import { mastodonUrl } from "../reader/mastodon-read";
import type { MastodonRead } from "../reader/mastodon-read";

type Transport = (
  op: MastodonRead,
  origin: MastodonInstance,
  deadline: AbortSignal,
  media: boolean
) => Promise<unknown>;
interface Entry {
  id: string;
  signal: AbortSignal;
  result: PromiseWithResolvers<unknown>;
}

const rows = z.array(z.object({ id: mastodonLocalId }).passthrough()).max(20);

// Only public, simultaneous reads share a transport. Each consumer must
// still normalize the result and pass its own visibility and revision checks.
export function createMastodonReads(load: Transport) {
  const shared = concurrentPublicRead<unknown>();
  const groups = new Map<MastodonInstance, Entry[]>();
  async function flush(origin: MastodonInstance, group: Entry[]) {
    if (groups.get(origin) === group) {
      groups.delete(origin);
    }
    const live = group.filter((entry) => !entry.signal.aborted);
    for (const entry of group) {
      if (entry.signal.aborted) {
        entry.result.reject(entry.signal.reason);
      }
    }
    const [first] = live;
    if (!first) {
      return;
    }
    const controller = new AbortController();
    const cancel = () => {
      if (live.every((entry) => entry.signal.aborted)) {
        controller.abort();
      }
    };
    for (const entry of live) {
      entry.signal.addEventListener("abort", cancel, { once: true });
    }
    try {
      if (live.length === 1) {
        first.result.resolve(
          await load(
            { kind: "status", id: first.id },
            origin,
            controller.signal,
            true
          )
        );
        return;
      }
      const data = rows.parse(
        await load(
          { kind: "batch", ids: live.map((entry) => entry.id) },
          origin,
          controller.signal,
          true
        )
      );
      const byId = new Map(data.map((row) => [row.id, row]));
      if (data.length !== byId.size) {
        throw new Error("Duplicate origin status");
      }
      for (const entry of live) {
        const row = byId.get(entry.id);
        // Omission is inconclusive. Only a direct read can confirm a deletion.
        if (row) {
          entry.result.resolve(row);
        } else {
          entry.result.reject(new Error("Missing media status"));
        }
      }
    } catch (error) {
      for (const entry of live) {
        entry.result.reject(error);
      }
    } finally {
      for (const entry of live) {
        entry.signal.removeEventListener("abort", cancel);
      }
    }
  }
  return (
    op: MastodonRead,
    origin: MastodonInstance,
    signal: AbortSignal,
    media: boolean
  ) => {
    // A media denial must not consume a detail request's reserved capacity.
    const key = `${media ? "media" : "interactive"}:${mastodonUrl(origin, op)}`;
    return shared(key, signal, (deadline) => {
      if (!media || op.kind !== "status") {
        return load(op, origin, deadline, media);
      }
      const group = groups.get(origin) ?? [];
      if (!group.length) {
        groups.set(origin, group);
        setTimeout(() => {
          void flush(origin, group);
        }, 15);
      }
      const result = Promise.withResolvers<unknown>();
      group.push({ id: op.id, signal: deadline, result });
      if (group.length === 20) {
        groups.delete(origin);
      }
      return result.promise;
    });
  };
}
