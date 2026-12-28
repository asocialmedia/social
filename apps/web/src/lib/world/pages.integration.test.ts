import { expect, test } from "bun:test";

import { recordPromotionObservations } from "@asm/db";
import { defaultNetworkPreferences } from "@asm/protocols/discovery";
import { sources } from "@asm/ui/lib/world-stories";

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
  "a late promotion verdict cannot corroborate another publisher on Trending or a saved continuation",
  async () => {
    const trending = { ...options, sort: "Trending" as const };
    const inventory = edition(40).map((item, index) => ({
      ...item,
      source: index % 2 ? ("verge" as const) : ("bbc" as const),
      tags: [`Robotics ${Math.floor(index / 2)}`],
      summary: index % 2 ? "Shop our new designs today" : item.summary,
    }));
    const head = await worldPage(inventory, trending, null);
    expect(head?.nextCursor).toBeTruthy();
    expect(head?.total).toBe(40);
    const shown = new Set(head?.stories.map((item) => item.key));
    const index = inventory.findIndex(
      (item, i) =>
        i % 2 === 0 && !shown.has(item.key) && !shown.has(inventory[i + 1].key)
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const rows = inventory.slice(index, index + 2);
    const [report, offer] = rows;
    const before = await worldPage(rows, trending, null);
    expect(before?.stories).toHaveLength(2);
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
    const next = await worldPage(inventory, trending, head?.nextCursor ?? null);
    expect(next?.stories.some((item) => item.key === report.key)).toBe(false);
    const tail = await worldPage(inventory, trending, next?.nextCursor ?? null);
    expect(tail?.stories.some((item) => item.key === report.key)).toBe(false);
    const after = await worldPage(rows, trending, null);
    expect(after?.stories).toEqual([]);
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

integration(
  "Mixed page one and live probes share a stable order and preserve publisher filters",
  async () => {
    const rows = edition(384).map((item, index) => ({
      ...item,
      source: sources[index % sources.length],
    }));
    const opts = {
      ...options,
      sort: "Mixed" as const,
      rotationScope: crypto.randomUUID(),
    };
    const first = await worldPage(rows, opts, null);
    const live = await worldPage(rows, { ...opts, live: true }, null);
    const repeated = await worldPage(rows, opts, null);
    expect(first?.stories).toHaveLength(18);
    expect(live?.stories).toEqual(first?.stories);
    expect(repeated?.stories).toEqual(first?.stories);
    expect(repeated?.nextCursor).toBe(first?.nextCursor);
    const muted = first?.stories[0].source ?? "bbc";
    const changed = await worldPage(rows, { ...opts, muted: [muted] }, null);
    expect(changed?.stories.some((story) => story.source === muted)).toBe(
      false
    );
    expect(
      changed?.overview?.popular.some((story) => story.source === muted)
    ).toBe(false);
    expect(
      await worldPage(
        rows,
        { ...opts, muted: [muted] },
        first?.nextCursor ?? null
      )
    ).toBeNull();
    const next = await worldPage(
      [...edition(2), ...rows],
      opts,
      first?.nextCursor ?? null
    );
    const previous = new Set(first?.stories.map((story) => story.key));
    expect(next?.stories).toHaveLength(18);
    expect(next?.stories.every((story) => !previous.has(story.key))).toBe(true);
  }
);

integration(
  "a cached directory and sidebar recheck promotions and pick up replacements",
  async () => {
    const rows = edition(80);
    const [offer] = rows;
    offer.summary = "Shop our new designs today";
    const first = await worldPage(rows, options, null);
    expect(first?.stories[0].key).toBe(offer.key);
    expect(first?.overview?.popular[0].key).toBe(offer.key);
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
    const refreshed = await worldPage(rows, options, null);
    expect(refreshed?.stories).toHaveLength(18);
    expect(refreshed?.stories[0].key).toBe(rows[1].key);
    expect(refreshed?.overview?.popular[0].key).toBe(rows[1].key);
    const updated = [
      { ...offer, summary: "A new discovery" },
      ...rows.slice(1),
    ];
    const edited = await worldPage(updated, options, null);
    expect(edited?.stories[0].key).toBe(offer.key);
  }
);

const sampleStats = ([cold, ...warm]: number[]) => {
  warm.sort((a, b) => a - b);
  return { cold, p50: warm[6], p95: warm[11] };
};

test.skipIf(
  process.env.ASM_TEST_CONTAINERS !== "1" || process.env.ASM_WORLD_BENCH !== "1"
)(
  "benchmark World directory reads against local Redis",
  async () => {
    const rows = edition(12_000).map((item, index) => ({
      ...item,
      source: sources[index % sources.length],
      title: `Science dispatch ${index} reveals new findings about region ${index % 89}`,
      summary:
        "Scientists released a new set of public measurements from the study.",
      tags: ["Science", "Research"],
      published: item.published - index * 30_000,
    }));
    const measure = async (sort: "Mixed" | "Latest" | "Trending") => {
      const opts = { ...options, sort, rotationScope: crypto.randomUUID() };
      const heads = new Set<string>();
      const initial: number[] = [];
      const continuation: number[] = [];
      for (let sample = 0; sample < 13; sample += 1) {
        const start = performance.now();
        // oxlint-disable-next-line no-await-in-loop -- Measure serial requests without queueing.
        const page = await worldPage(rows, opts, null);
        const afterFirst = performance.now();
        expect(page?.nextCursor).toBeTruthy();
        heads.add(JSON.stringify(page?.stories.map(({ key }) => key)));
        // oxlint-disable-next-line no-await-in-loop -- Use the cursor from this specific read.
        const more = await worldPage(rows, opts, page?.nextCursor ?? null);
        continuation.push(performance.now() - afterFirst);
        initial.push(afterFirst - start);
        expect(more?.stories).toHaveLength(18);
      }
      expect(heads.size).toBe(1);
      console.info(
        JSON.stringify({
          event: "world_bench",
          sort,
          rows: rows.length,
          heads: heads.size,
          initial: sampleStats(initial),
          continuation: sampleStats(continuation),
        })
      );
    };
    await measure("Mixed");
    await measure("Latest");
    await measure("Trending");
  },
  120_000
);
