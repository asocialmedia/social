import {
  externalBlockIds,
  hiddenExternalTargets,
  readNetworkPreferences,
  redis,
} from "@asm/db";

import { getSessionFromApi } from "@/lib/auth/session";

import { lemmyDigest, lemmySource } from "./lemmy-source";

const restrictionKey = (identity: string) =>
  `asm:protocols:lemmy:restriction:${identity}`;

export async function viewerLemmySource() {
  const session = await getSessionFromApi();
  return lemmySourceForViewer(session?.user.id);
}

export async function lemmySourceForViewer(viewer: string | undefined) {
  const [settings, blocked] = await Promise.all([
    viewer ? readNetworkPreferences(viewer) : null,
    externalBlockIds(viewer),
  ]);
  const showExplicitContent = Boolean(
    settings?.preferences.showExplicitContent
  );
  const source = lemmySource({
    showExplicitContent,
    avoidedTopics: settings?.preferences.avoidedTopics ?? [],
    async hidden(ids, mature = new Set<string>()) {
      // Mark observed mature records even when this viewer cannot see them.
      // An older safe listing must not override a newer restriction.
      if (mature.size) {
        await redis.eval(
          `for _, key in ipairs(KEYS) do
            if redis.call('GET', key) ~= 'withdrawn' then
              redis.call('SET', key, 'mature', 'EX', 90)
            end
          end
          return 1`,
          mature.size,
          ...[...mature].map((id) => restrictionKey(lemmyDigest(id)))
        );
      }
      const targets = [...new Set(ids.filter(Boolean))];
      if (!targets.length) {
        return new Set<string>();
      }
      const [hidden, restrictions] = await Promise.all([
        hiddenExternalTargets(targets),
        redis.mget(...targets.map((id) => restrictionKey(lemmyDigest(id)))),
      ]);
      for (const [index, target] of targets.entries()) {
        if (
          blocked.has(target) ||
          restrictions[index] === "withdrawn" ||
          (restrictions[index] === "mature" &&
            (!showExplicitContent || !mature.has(target)))
        ) {
          hidden.add(target);
        }
      }
      return hidden;
    },
    async withdraw(identity) {
      await redis.set(restrictionKey(identity), "withdrawn", "EX", 90);
    },
  });
  return { ...source, viewer };
}
