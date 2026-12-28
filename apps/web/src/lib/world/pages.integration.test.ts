import { expect, test } from "bun:test";

import { recordPromotionObservations } from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";

import { nextRotationState, worldPage } from "./pages";
import { worldPromotionPost } from "./promotion";
import type { WorldStory } from "./stories";

const options = {
  viewer: "",
  source: "all",
  sort: "Latest",
  query: "",
  home: false,
} as const;

function edition(count: number): WorldStory[] {
  const now = Date.now();
  return Array.from({ length: count }, (_, index) => {
    const key = Bun.SHA256.hash(crypto.randomUUID(), "hex");
    return {
      key,
      source: "bbc",
      title: `Science dispatch ${index}`,
      summary: "A discovery",
      author: "Reporter",
      url: `https://example.org/${key}`,
      published: now - index * 1000,
      tags: ["science"],
    };
  });
}

const integration = test.skipIf(process.env.ASM_TEST_CONTAINERS !== "1");

integration(
  "a pinned World order refills past missing stories, edited ads and late cached verdicts",
  async () => {
    const items = edition(150);
    const [offer] = items.slice(110);
    offer.summary = "Shop our new designs today";
    const first = await worldPage(items, options, null);
    expect(first?.stories).toHaveLength(18);
    expect(first?.nextCursor).toBeTruthy();
    await recordPromotionObservations([
      {
        post: worldPromotionPost(offer),
        model: {
          commercial: 0.99,
          solicitation: 0.99,
          creative: 0.99,
          editorial: 0.01,
        },
      },
    ]);
    const updated = [
      ...edition(2),
      ...items.slice(0, 18),
      { ...items[109], title: "Sponsored: An exclusive launch" },
      ...items.slice(110),
    ];
    const second = await worldPage(updated, options, first?.nextCursor ?? null);
    expect(second?.stories.map((story) => story.key)).toEqual(
      items.slice(111, 129).map((story) => story.key)
    );
    expect(second?.nextCursor?.split(".")[1]).toBe("129");
    const third = await worldPage(updated, options, second?.nextCursor ?? null);
    expect(third?.stories[0]?.key).toBe(items[129].key);

    const head = await worldPage([offer], options, null);
    expect(head?.stories).toEqual([]);
    expect(head?.overview?.popular).toEqual([]);
    const edited = await worldPage(
      [{ ...offer, summary: "A new discovery" }],
      options,
      null
    );
    expect(edited?.stories).toHaveLength(1);
    const search = await worldPage(
      [offer],
      { ...options, query: "designs" },
      null
    );
    expect(search?.stories).toHaveLength(1);
  }
);

integration(
  "directory Trending rechecks engagement on continuation and never pads with quiet stories",
  async () => {
    const items = edition(60);
    const hn = items.slice(20).map((story, index) => ({
      ...story,
      source: "hackernews" as const,
      hnId: 1000 + index,
      points: 100 - index,
    }));
    const trending = { ...options, sort: "Trending" as const };
    const first = await worldPage(
      [...items.slice(0, 20), ...hn],
      trending,
      null
    );
    expect(first?.total).toBe(40);
    expect(first?.nextCursor).toBeTruthy();
    const remaining = hn
      .slice(18)
      .map((story, index) => (index < 3 ? { ...story, points: 0 } : story));
    const second = await worldPage(
      remaining,
      trending,
      first?.nextCursor ?? null
    );
    expect(second?.stories.map((story) => story.key)).toEqual(
      hn.slice(21, 39).map((story) => story.key)
    );
    const quiet = await worldPage(items, trending, null);
    expect(quiet?.stories).toEqual([]);
  }
);

integration(
  "a suppressed Latest prefix refills in order without exposing the unchecked tail",
  async () => {
    const items = edition(545);
    const offers = items.slice(0, 512).map((story) => ({
      ...story,
      summary: "Shop our new designs today",
    }));
    const rows = offers.map((story) => ({
      post: worldPromotionPost(story),
      model: {
        commercial: 0.99,
        solicitation: 0.99,
        creative: 0.99,
        editorial: 0.01,
      },
    }));
    await Promise.all(
      [0, 200, 400].map((start) =>
        recordPromotionObservations(rows.slice(start, start + 200))
      )
    );
    const stories = [...offers, ...items.slice(512)];
    const first = await worldPage(stories, options, null);
    expect(first?.stories.map((story) => story.key)).toEqual(
      items.slice(512, 530).map((story) => story.key)
    );
    expect(first?.nextCursor).toBeTruthy();
    const next = await worldPage(stories, options, first?.nextCursor ?? null);
    expect(next?.stories.map((story) => story.key)).toEqual(
      items.slice(530).map((story) => story.key)
    );
    expect(next?.nextCursor).toBeNull();
  }
);

test("rotation state decays prior counts before adding the served page", () => {
  const decayed = nextRotationState(
    {
      recentCategories: { Science: 4, Music: 1 },
      recentOutlets: { quanta: 4, pitchfork: 1, bbc: 2 },
    },
    [{ source: "bbc" }, { source: "bbc" }]
  );
  expect(decayed?.recentOutlets).toEqual({ quanta: 2, bbc: 3 });
  expect(decayed?.recentCategories).toEqual({ Science: 2, World: 2 });
  expect(nextRotationState(decayed, [])).toBeUndefined();
});

integration(
  "focused Home applies outlet mutes before sampling, boosts pinned matches and isolates cursors",
  async () => {
    const items = edition(15).map((entry, index): WorldStory => ({
      ...entry,
      source: index < 2 ? "guardian" : "anime",
      tags: ["Anime"],
    }));
    const scope: Parameters<typeof worldPage>[1] = {
      ...options,
      home: true,
      viewer: crypto.randomUUID(),
      sort: "Mixed",
      live: true,
      context: {
        selected: { id: "default", interests: ["anime"], name: "Everyday" },
        preferences: defaultNetworkPreferences(),
        profile: { tagWeights: { anime: 1 } },
        topicScope: undefined,
        revision: 1,
      },
    };
    const pinned = await worldPage(
      items,
      { ...scope, pinned: ["anime"] },
      null
    );
    expect(pinned?.stories[0]?.source).toBe("anime");
    const muted = await worldPage(
      items,
      { ...scope, muted: ["guardian"] },
      null
    );
    expect(muted?.stories).toHaveLength(10);
    expect(muted?.stories.every((entry) => entry.source === "anime")).toBe(
      true
    );
    expect(muted?.nextCursor).toBeTruthy();
    expect(await worldPage(items, scope, muted?.nextCursor ?? null)).toBeNull();
    const rest = await worldPage(
      items,
      { ...scope, muted: ["guardian"] },
      muted?.nextCursor ?? null
    );
    expect(rest?.stories).toHaveLength(3);
    expect(rest?.nextCursor).toBeNull();
    const chronological = await worldPage(
      items,
      { ...scope, sort: "Latest", pinned: ["anime"] },
      null
    );
    expect(chronological?.stories[0]?.source).toBe("guardian");
  }
);
