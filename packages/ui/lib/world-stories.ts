export const outlets = {
  bbc: "BBC News",
  atlantic: "The Atlantic",
  nasa: "NASA",
  anime: "Anime News Network",
  eurogamer: "Eurogamer",
  variety: "Variety",
  lobsters: "Lobste.rs",
  science: "ScienceDaily",
  hackernews: "Hacker News",
  guardian: "The Guardian",
  toi: "Times of India",
  verge: "The Verge",
  wired: "WIRED",
  insider: "Business Insider",
  wsj: "WSJ Markets",
  ign: "IGN",
};
export type Outlet = keyof typeof outlets;
export const sources = Object.keys(outlets) as Outlet[];

export interface OutletTheme {
  accent: string;
  category: string;
  tint: string;
}

// Uniform brand metadata shared by web and mobile World cards so every outlet
// stays distinctly identifiable without altering card structure or hierarchy.
export const outletThemes: Record<Outlet, OutletTheme> = {
  bbc: {
    accent: "#dc2626",
    category: "World",
    tint: "rgba(220, 38, 38, 0.14)",
  },
  atlantic: {
    accent: "#e11d48",
    category: "Essays",
    tint: "rgba(225, 29, 72, 0.14)",
  },
  nasa: {
    accent: "#2563eb",
    category: "Space",
    tint: "rgba(37, 99, 235, 0.14)",
  },
  anime: {
    accent: "#db2777",
    category: "Anime",
    tint: "rgba(219, 39, 119, 0.14)",
  },
  eurogamer: {
    accent: "#0284c7",
    category: "Gaming",
    tint: "rgba(2, 132, 199, 0.14)",
  },
  variety: {
    accent: "#d97706",
    category: "Culture",
    tint: "rgba(217, 119, 6, 0.14)",
  },
  lobsters: {
    accent: "#c2410c",
    category: "Tech",
    tint: "rgba(194, 65, 12, 0.14)",
  },
  science: {
    accent: "#0d9488",
    category: "Science",
    tint: "rgba(13, 148, 136, 0.14)",
  },
  hackernews: {
    accent: "#f97316",
    category: "Tech",
    tint: "rgba(249, 115, 22, 0.14)",
  },
  guardian: {
    accent: "#3b82f6",
    category: "World",
    tint: "rgba(59, 130, 246, 0.14)",
  },
  toi: {
    accent: "#ef4444",
    category: "News",
    tint: "rgba(239, 68, 68, 0.14)",
  },
  verge: {
    accent: "#c026d3",
    category: "Tech",
    tint: "rgba(192, 38, 211, 0.14)",
  },
  wired: {
    accent: "#a1a1aa",
    category: "Tech",
    tint: "rgba(161, 161, 170, 0.14)",
  },
  insider: {
    accent: "#0891b2",
    category: "Business",
    tint: "rgba(8, 145, 178, 0.14)",
  },
  wsj: {
    accent: "#ca8a04",
    category: "Markets",
    tint: "rgba(202, 138, 4, 0.14)",
  },
  ign: {
    accent: "#ef4444",
    category: "Gaming",
    tint: "rgba(239, 68, 68, 0.14)",
  },
};

export interface WorldStory {
  key: string;
  source: Outlet;
  title: string;
  url: string;
  published: number;
  summary: string;
  author: string;
  tags: string[];
  image?: string;
  media?: { kind: "video" | "audio"; url: string };
  discussion?: string;
  hnId?: number;
  viewCount?: number;
  points?: number;
  comments?: number;
}

// One turn per outlet per round. The freshest remaining lead goes first.
export function mixStories(stories: WorldStory[]) {
  const queues = sources.map((source) =>
    stories
      .filter((story) => story.source === source)
      .toSorted((a, b) => b.published - a.published)
  );
  const seen = new Set<string>();
  const result: WorldStory[] = [];
  while (queues.some((queue) => queue.length)) {
    queues.sort((a, b) => (b[0]?.published ?? 0) - (a[0]?.published ?? 0));
    for (const queue of queues) {
      const story = queue.shift();
      if (story && !seen.has(story.url)) {
        seen.add(story.url);
        result.push(story);
      }
    }
  }
  return result;
}

export interface WorldEntry extends WorldStory {
  profileRevision?: number;
  vote?: number;
  amplifications?: number;
  eddies?: number;
  saved?: boolean;
  matched?: string[];
}
export function worldRevision(story: WorldEntry) {
  return story.profileRevision === undefined
    ? ""
    : `&revision=${story.profileRevision}`;
}

export interface WorldPage {
  stories: WorldEntry[];
  opens: Record<string, number>;
  nextCursor: string | null;
  total: number;
  overview?: {
    stats: Record<string, number>;
    popular: WorldStory[];
    ranked: boolean;
  };
}
export function worldFeedPost(story: WorldEntry, avatarUrl: string) {
  const userId = `world:${story.source}`;
  const username = new URL(story.url).hostname.replace(/^www[.]/u, "");
  const displayName = outlets[story.source];
  const tags = [
    ...new Set(
      story.tags
        .map((tag) => tag.trim().replace(/^#/u, "").replaceAll(/\s+/gu, "_"))
        .filter((tag) => /^[\p{L}\p{N}_]{1,40}$/u.test(tag))
    ),
  ].slice(0, 3);
  return {
    id: `world:${story.key}`,
    userId,
    user: { id: userId, avatarUrl, username, displayName },
    content: story.summary || story.title,
    createdAt: new Date(story.published).toISOString(),
    tags: tags.map((name) => ({ id: name, name })),
    embeds: [
      {
        type: "link",
        url: story.url,
        siteName: displayName,
        imageUrl: story.image ?? null,
        title: story.title,
        description: "",
      },
    ],
    ...(story.viewCount === undefined ? {} : { viewCount: story.viewCount }),
    aura: story.amplifications ?? 0,
    _count: {
      bookmarks: 0,
      comments: story.eddies ?? 0,
      responses: 0,
      vote: story.amplifications ?? 0,
    },
  };
}

export function articleIdentity(url: string) {
  try {
    const parsed = new URL(url);
    const params = [...parsed.searchParams]
      .filter(
        ([key]) =>
          !/^(?:utm_.+|ref|ref_src|fbclid|gclid|mc_cid|mc_eid|campaign|source|share)$/i.test(
            key
          )
      )
      .map(([key, value]) => [key, value].map(encodeURIComponent).join("="))
      .toSorted();
    return (
      parsed.hostname.replace(/^www\./i, "") +
      parsed.pathname.replace(/\/(?:amp\/?)?$/i, "") +
      (params.length ? `?${params.join("&")}` : "")
    );
  } catch {
    return url;
  }
}

export function uniqueArticles<T extends WorldStory>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const url = articleIdentity(item.url);
    const title = item.title
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]/gu, "");
    const keys = [`key:${item.key}`, `url:${url}`];
    if (title.length >= 28) {
      keys.push(`title:${title}`);
    }
    if (keys.some((key) => seen.has(key))) {
      return false;
    }
    for (const key of keys) {
      seen.add(key);
    }
    return true;
  });
}

export type HomeStorySort = "Latest" | "Trending" | "Mixed";

export function homeStorySort(variant: string | undefined): HomeStorySort {
  if (variant === "latest") {
    return "Latest";
  }
  return variant === "trending" ? "Trending" : "Mixed";
}

export const worldLeadSlot = "world:lead";

export function homeSlots<T>(
  rows: readonly T[],
  articles: WorldEntry[],
  id: (row: T) => string,
  links: (row: T) => string[],
  end: (row: T) => boolean,
  createdAt?: (row: T) => string
) {
  const slots = new Map<string, WorldEntry>();
  if (!articles.length || !rows.length) {
    return { slots, tail: uniqueArticles(articles) };
  }
  const existing = new Set(
    rows.flatMap(links).filter(Boolean).map(articleIdentity)
  );
  const eligible = uniqueArticles(articles).filter(
    (item) => !existing.has(articleIdentity(item.url))
  );
  if (createdAt) {
    // Latest can only insert at a chronological gap between complete threads.
    // Leave older stories for later pages instead of pinning them to the first screen.
    const threads: { position: number; row: T; newest: number }[] = [];
    let newest = 0;
    for (const [position, row] of rows.entries()) {
      newest = Math.max(newest, Date.parse(createdAt(row)) || 0);
      if (end(row)) {
        threads.push({ position, row, newest });
        newest = 0;
      }
    }
    let index = 0;
    let lastSlot = -4;
    for (const [group, thread] of threads.entries()) {
      if (group === 0 && eligible[0]?.published > thread.newest) {
        slots.set(worldLeadSlot, eligible[0]);
        lastSlot = -1;
      }
      // A mobile thread may start with a root much older than its newest reply.
      const floor = threads[group + 1]?.newest ?? thread.newest;
      while (eligible[index] && eligible[index].published > thread.newest) {
        index += 1;
      }
      const story = eligible[index];
      if (
        story &&
        story.published >= floor &&
        thread.position - lastSlot >= 4
      ) {
        slots.set(id(thread.row), story);
        lastSlot = thread.position;
        index += 1;
      }
    }
    // Only append stories older than the final thread once the other sources end.
    const placed = new Set(slots.values());
    const last = threads.at(-1);
    const cutoff = last?.position === rows.length - 1 ? last.newest : 0;
    return {
      slots,
      tail: eligible.filter(
        (item) => item.published <= cutoff && !placed.has(item)
      ),
    };
  }
  let count = 0;
  for (const row of rows) {
    if (!end(row)) {
      continue;
    }
    count += 1;
    if (count % 6 === 4 && eligible[slots.size]) {
      slots.set(id(row), eligible[slots.size]);
    }
  }
  if (!slots.size && eligible.length && rows.length) {
    const last = rows.at(-1);
    if (last && end(last)) {
      slots.set(id(last), eligible[0]);
    }
  }
  return { slots, tail: eligible.slice(slots.size) };
}

export function articleLinks(content: string | null | undefined) {
  return content?.match(/https?:\/\/[^\s<>"']+/gu) ?? [];
}

// Page one can change order without any new articles. Ignore links already
// loaded on later pages, including syndication and tracking URL variants.
export function freshWorldStories(
  current: WorldEntry[],
  incoming: WorldEntry[]
) {
  const known = new Set(current.map((item) => item.key));
  let latest = 0;
  for (const item of current) {
    latest = Math.max(latest, item.published || 0);
  }
  return uniqueArticles([...current, ...incoming]).filter(
    (item) => !known.has(item.key) && (!latest || item.published >= latest)
  );
}

// Link embeds require absolute URLs. Clients resolve this exact path against their own API origin.
export function worldImageUrl(key: string) {
  return `https://asocialmedia.cc/api/world/image?key=${key}`;
}
export function worldImagePath(url: string) {
  return /^https:\/\/asocialmedia\.cc\/api\/world\/image\?key=[a-f0-9]{64}$/u.test(
    url
  )
    ? url.slice("https://asocialmedia.cc".length)
    : null;
}

function decodeWorldPage(response: Response): Promise<WorldPage> {
  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Please wait before refreshing World."
        : "Couldn’t load World."
    );
  }
  return response.json();
}

// An expired order can only be resumed if rebuilding the head returns the same
// content and scope digest. Otherwise let the caller merge the new head by identity.
export async function readWorldPage(
  load: (cursor?: string) => Promise<Response>,
  cursor?: string
): Promise<WorldPage> {
  const result = await load(cursor);
  if (!cursor || result.status !== 410) {
    return decodeWorldPage(result);
  }
  await result.body?.cancel();
  const head = await decodeWorldPage(await load());
  if (
    head.nextCursor &&
    head.nextCursor.split(".")[0] === cursor.split(".")[0]
  ) {
    return decodeWorldPage(await load(cursor));
  }
  return head;
}
