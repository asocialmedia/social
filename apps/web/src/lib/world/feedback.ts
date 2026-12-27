import { recordNetworkSignal, removeNetworkSignal } from "@asm/db";
import type { WorldStory } from "@asm/ui/lib/world-stories";

import { networkFeedContext } from "@/lib/recommendations/network-context";

import { eligibleWorldStories } from "./eligibility";
import { rankArticles } from "./ranking";

// Only the active profile's matching publisher tags may influence its recommendations.
// Undoing a mute must also remove its durable negative signal.
export async function learnWorldAction(
  viewer: string,
  story: WorldStory,
  revision: string | null,
  action: "bookmark" | "comment" | 1 | 0 | -1
) {
  if (!revision || !/^\d{1,12}$/u.test(revision)) {
    return false;
  }
  const context = await networkFeedContext(viewer);
  if (context.revision !== Number(revision)) {
    return false;
  }
  const id = `world:${story.key}`;
  const profile = context.selected.id;
  if (action === 0 || action === 1) {
    const removed = await removeNetworkSignal(
      viewer,
      profile,
      "notInterested",
      id
    );
    if (action === 0) {
      return removed;
    }
  }
  const now = Date.now();
  const [eligible] = rankArticles([story], context, {}, new Map(), now, true);
  const tags = eligible?.matched
    ?.filter((topic) => topic.length <= 64)
    .slice(0, 20);
  if (!tags?.length) {
    return false;
  }
  const [visible] = await eligibleWorldStories([story], viewer);
  if (!visible) {
    return false;
  }
  return recordNetworkSignal(
    viewer,
    profile,
    {
      authorId: `world:${story.source}`,
      createdAt: now,
      kind: typeof action === "string" ? action : voteSignal(action),
      tags,
    },
    id,
    false,
    undefined,
    context.revision
  );
}

function voteSignal(value: 1 | -1) {
  return value === 1 ? "amplify" : "notInterested";
}
