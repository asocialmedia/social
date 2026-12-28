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
  const viewer = session?.user.id;
  const [settings, blocked] = await Promise.all([
    viewer ? readNetworkPreferences(viewer) : null,
    externalBlockIds(viewer),
  ]);
  const showExplicitContent = Boolean(
    settings?.preferences.showExplicitContent
  );
  return lemmySource({
    showExplicitContent,
    avoidedTopics: settings?.preferences.avoidedTopics ?? [],
    async hidden(ids) {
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
          (restrictions[index] === "mature" && !showExplicitContent)
        ) {
          hidden.add(target);
        }
      }
      return hidden;
    },
    async restrict(identity, reason) {
      // A newer lookup must win over a list still cached on another replica.
      const key = restrictionKey(identity);
      await (reason === "withdrawn"
        ? redis.set(key, reason, "EX", 90)
        : redis.set(key, reason, "EX", 90, "NX"));
    },
  });
}
