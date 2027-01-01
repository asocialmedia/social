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
  arstechnica: "Ars Technica",
  mittech: "MIT Technology Review",
  quanta: "Quanta Magazine",
  dezeen: "Dezeen",
  colossal: "Colossal",
  pitchfork: "Pitchfork",
  bandcamp: "Bandcamp Daily",
  lithub: "Literary Hub",
  aeon: "Aeon",
  atlasobscura: "Atlas Obscura",
  thehindu: "The Hindu",
  npr: "NPR",
  grist: "Grist",
  petapixel: "PetaPixel",
  krebs: "Krebs on Security",
  bbcsport: "BBC Sport",
  animecorner: "Anime Corner",
  anitrendz: "Anime Trending",
};
export type Outlet = keyof typeof outlets;
export const sources = Object.keys(outlets) as Outlet[];

export type WorldCategory =
  | "All"
  | "World"
  | "India"
  | "Tech"
  | "Science"
  | "Design"
  | "Music"
  | "Culture"
  | "Gaming"
  | "Sports";

export interface OutletTheme {
  accent: string;
  category: string;
  group: Exclude<WorldCategory, "All">;
  tint: string;
  // Tinted dual-border aura card palette (generalized from .hn-story-solid)
  // used when a World story is shared into the composer and published feed.
  lightTop: string;
  lightBottom: string;
  darkTop: string;
  darkBottom: string;
  inkLight: string;
  inkDark: string;
}

// Uniform brand metadata shared by web and mobile World cards so every outlet
// stays distinctly identifiable without altering card structure or hierarchy.
export const outletThemes: Record<Outlet, OutletTheme> = {
  bbc: {
    accent: "#dc2626",
    category: "World",
    group: "World",
    darkBottom: "#361215",
    darkTop: "#47181c",
    inkDark: "#fca5a5",
    inkLight: "#b91c1c",
    lightBottom: "#fee2e2",
    lightTop: "#fef2f2",
    tint: "rgba(220, 38, 38, 0.14)",
  },
  atlantic: {
    accent: "#e11d48",
    category: "Essays",
    group: "Culture",
    darkBottom: "#36111c",
    darkTop: "#471726",
    inkDark: "#fda4af",
    inkLight: "#be123c",
    lightBottom: "#ffe4e6",
    lightTop: "#fff1f2",
    tint: "rgba(225, 29, 72, 0.14)",
  },
  nasa: {
    accent: "#2563eb",
    category: "Space",
    group: "Science",
    darkBottom: "#101f3d",
    darkTop: "#162a52",
    inkDark: "#93c5fd",
    inkLight: "#1d4ed8",
    lightBottom: "#dbeafe",
    lightTop: "#eff6ff",
    tint: "rgba(37, 99, 235, 0.14)",
  },
  anime: {
    accent: "#db2777",
    category: "Anime",
    group: "Gaming",
    darkBottom: "#36112a",
    darkTop: "#471737",
    inkDark: "#f9a8d4",
    inkLight: "#be185d",
    lightBottom: "#fce7f3",
    lightTop: "#fdf2f8",
    tint: "rgba(219, 39, 119, 0.14)",
  },
  eurogamer: {
    accent: "#0284c7",
    category: "Gaming",
    group: "Gaming",
    darkBottom: "#0e2638",
    darkTop: "#14344c",
    inkDark: "#7dd3fc",
    inkLight: "#0369a1",
    lightBottom: "#e0f2fe",
    lightTop: "#f0f9ff",
    tint: "rgba(2, 132, 199, 0.14)",
  },
  variety: {
    accent: "#d97706",
    category: "Culture",
    group: "Culture",
    darkBottom: "#38220d",
    darkTop: "#4a2e12",
    inkDark: "#fcd34d",
    inkLight: "#b45309",
    lightBottom: "#fef3c7",
    lightTop: "#fffbeb",
    tint: "rgba(217, 119, 6, 0.14)",
  },
  lobsters: {
    accent: "#c2410c",
    category: "Tech",
    group: "Tech",
    darkBottom: "#3a1a0c",
    darkTop: "#4a2410",
    inkDark: "#fdba74",
    inkLight: "#c2410c",
    lightBottom: "#ffedd5",
    lightTop: "#fff7ed",
    tint: "rgba(194, 65, 12, 0.14)",
  },
  science: {
    accent: "#0d9488",
    category: "Science",
    group: "Science",
    darkBottom: "#0d2b2a",
    darkTop: "#133a38",
    inkDark: "#5eead4",
    inkLight: "#0f766e",
    lightBottom: "#ccfbf1",
    lightTop: "#f0fdfa",
    tint: "rgba(13, 148, 136, 0.14)",
  },
  hackernews: {
    accent: "#f97316",
    category: "Tech",
    group: "Tech",
    darkBottom: "#3a1a0c",
    darkTop: "#4a2410",
    inkDark: "#fdba74",
    inkLight: "#c2410c",
    lightBottom: "#ffedd5",
    lightTop: "#fff7ed",
    tint: "rgba(249, 115, 22, 0.14)",
  },
  guardian: {
    accent: "#3b82f6",
    category: "World",
    group: "World",
    darkBottom: "#11203b",
    darkTop: "#172c52",
    inkDark: "#93c5fd",
    inkLight: "#1d4ed8",
    lightBottom: "#dbeafe",
    lightTop: "#eff6ff",
    tint: "rgba(59, 130, 246, 0.14)",
  },
  toi: {
    accent: "#ef4444",
    category: "News",
    group: "India",
    darkBottom: "#381314",
    darkTop: "#49191b",
    inkDark: "#fca5a5",
    inkLight: "#b91c1c",
    lightBottom: "#fee2e2",
    lightTop: "#fef2f2",
    tint: "rgba(239, 68, 68, 0.14)",
  },
  verge: {
    accent: "#c026d3",
    category: "Tech",
    group: "Tech",
    darkBottom: "#31123b",
    darkTop: "#42184f",
    inkDark: "#e879f9",
    inkLight: "#a21caf",
    lightBottom: "#fae8ff",
    lightTop: "#fdf4ff",
    tint: "rgba(192, 38, 211, 0.14)",
  },
  wired: {
    accent: "#a1a1aa",
    category: "Tech",
    group: "Tech",
    darkBottom: "#232327",
    darkTop: "#2f2f35",
    inkDark: "#e4e4e7",
    inkLight: "#3f3f46",
    lightBottom: "#e4e4e7",
    lightTop: "#f4f4f5",
    tint: "rgba(161, 161, 170, 0.14)",
  },
  insider: {
    accent: "#0891b2",
    category: "Business",
    group: "World",
    darkBottom: "#0e2833",
    darkTop: "#133645",
    inkDark: "#67e8f9",
    inkLight: "#0e7490",
    lightBottom: "#cffafe",
    lightTop: "#ecfeff",
    tint: "rgba(8, 145, 178, 0.14)",
  },
  wsj: {
    accent: "#ca8a04",
    category: "Markets",
    group: "World",
    darkBottom: "#33280d",
    darkTop: "#443612",
    inkDark: "#fde047",
    inkLight: "#a16207",
    lightBottom: "#fef9c3",
    lightTop: "#fefce8",
    tint: "rgba(202, 138, 4, 0.14)",
  },
  ign: {
    accent: "#ef4444",
    category: "Gaming",
    group: "Gaming",
    darkBottom: "#381314",
    darkTop: "#49191b",
    inkDark: "#fca5a5",
    inkLight: "#b91c1c",
    lightBottom: "#fee2e2",
    lightTop: "#fef2f2",
    tint: "rgba(239, 68, 68, 0.14)",
  },
  arstechnica: {
    accent: "#ea580c",
    category: "Tech",
    group: "Tech",
    darkBottom: "#38190b",
    darkTop: "#4a210f",
    inkDark: "#fdba74",
    inkLight: "#c2410c",
    lightBottom: "#ffedd5",
    lightTop: "#fff7ed",
    tint: "rgba(234, 88, 12, 0.14)",
  },
  mittech: {
    accent: "#e11d48",
    category: "Tech",
    group: "Tech",
    darkBottom: "#36111c",
    darkTop: "#471726",
    inkDark: "#fda4af",
    inkLight: "#be123c",
    lightBottom: "#ffe4e6",
    lightTop: "#fff1f2",
    tint: "rgba(225, 29, 72, 0.14)",
  },
  quanta: {
    accent: "#f59e0b",
    category: "Science",
    group: "Science",
    darkBottom: "#38250a",
    darkTop: "#4a310e",
    inkDark: "#fcd34d",
    inkLight: "#b45309",
    lightBottom: "#fef3c7",
    lightTop: "#fffbeb",
    tint: "rgba(245, 158, 11, 0.14)",
  },
  dezeen: {
    accent: "#71717a",
    category: "Design",
    group: "Design",
    darkBottom: "#202024",
    darkTop: "#2c2c32",
    inkDark: "#d4d4d8",
    inkLight: "#3f3f46",
    lightBottom: "#e4e4e7",
    lightTop: "#f4f4f5",
    tint: "rgba(113, 113, 122, 0.14)",
  },
  colossal: {
    accent: "#0ea5e9",
    category: "Art",
    group: "Design",
    darkBottom: "#0c2538",
    darkTop: "#11334d",
    inkDark: "#7dd3fc",
    inkLight: "#0369a1",
    lightBottom: "#e0f2fe",
    lightTop: "#f0f9ff",
    tint: "rgba(14, 165, 233, 0.14)",
  },
  pitchfork: {
    accent: "#ec4899",
    category: "Music",
    group: "Music",
    darkBottom: "#361126",
    darkTop: "#471732",
    inkDark: "#f9a8d4",
    inkLight: "#be185d",
    lightBottom: "#fce7f3",
    lightTop: "#fdf2f8",
    tint: "rgba(236, 72, 153, 0.14)",
  },
  bandcamp: {
    accent: "#14b8a6",
    category: "Music",
    group: "Music",
    darkBottom: "#0b2c2a",
    darkTop: "#103b38",
    inkDark: "#5eead4",
    inkLight: "#0f766e",
    lightBottom: "#ccfbf1",
    lightTop: "#f0fdfa",
    tint: "rgba(20, 184, 166, 0.14)",
  },
  lithub: {
    accent: "#8b5cf6",
    category: "Books",
    group: "Culture",
    darkBottom: "#22163b",
    darkTop: "#2e1e52",
    inkDark: "#c4b5fd",
    inkLight: "#6d28d9",
    lightBottom: "#ede9fe",
    lightTop: "#f5f3ff",
    tint: "rgba(139, 92, 246, 0.14)",
  },
  aeon: {
    accent: "#6366f1",
    category: "Ideas",
    group: "Culture",
    darkBottom: "#171a3b",
    darkTop: "#202452",
    inkDark: "#a5b4fc",
    inkLight: "#4338ca",
    lightBottom: "#e0e7ff",
    lightTop: "#eef2ff",
    tint: "rgba(99, 102, 241, 0.14)",
  },
  atlasobscura: {
    accent: "#84cc16",
    category: "Travel",
    group: "Culture",
    darkBottom: "#1f2e0d",
    darkTop: "#2b4012",
    inkDark: "#bef264",
    inkLight: "#4d7c0f",
    lightBottom: "#ecfccb",
    lightTop: "#f7fee7",
    tint: "rgba(132, 204, 22, 0.14)",
  },
  thehindu: {
    accent: "#2563eb",
    category: "India",
    group: "India",
    darkBottom: "#101f3d",
    darkTop: "#162a52",
    inkDark: "#93c5fd",
    inkLight: "#1d4ed8",
    lightBottom: "#dbeafe",
    lightTop: "#eff6ff",
    tint: "rgba(37, 99, 235, 0.14)",
  },
  npr: {
    accent: "#ef4444",
    category: "News",
    group: "World",
    darkBottom: "#381314",
    darkTop: "#49191b",
    inkDark: "#fca5a5",
    inkLight: "#b91c1c",
    lightBottom: "#fee2e2",
    lightTop: "#fef2f2",
    tint: "rgba(239, 68, 68, 0.14)",
  },
  grist: {
    accent: "#16a34a",
    category: "Climate",
    group: "Science",
    darkBottom: "#0c2b18",
    darkTop: "#113b22",
    inkDark: "#86efac",
    inkLight: "#15803d",
    lightBottom: "#dcfce7",
    lightTop: "#f0fdf4",
    tint: "rgba(22, 163, 74, 0.14)",
  },
  petapixel: {
    accent: "#0284c7",
    category: "Photography",
    group: "Design",
    darkBottom: "#0e2638",
    darkTop: "#14344c",
    inkDark: "#7dd3fc",
    inkLight: "#0369a1",
    lightBottom: "#e0f2fe",
    lightTop: "#f0f9ff",
    tint: "rgba(2, 132, 199, 0.14)",
  },
  krebs: {
    accent: "#dc2626",
    category: "Security",
    group: "Tech",
    darkBottom: "#361215",
    darkTop: "#47181c",
    inkDark: "#fca5a5",
    inkLight: "#b91c1c",
    lightBottom: "#fee2e2",
    lightTop: "#fef2f2",
    tint: "rgba(220, 38, 38, 0.14)",
  },
  animecorner: {
    accent: "#ea580c",
    category: "Anime",
    group: "Gaming",
    darkBottom: "#371a0b",
    darkTop: "#4a230f",
    inkDark: "#fdba74",
    inkLight: "#9a3412",
    lightBottom: "#ffedd5",
    lightTop: "#fff7ed",
    tint: "rgba(234, 88, 12, 0.14)",
  },
  anitrendz: {
    accent: "#0284c7",
    category: "Anime",
    group: "Gaming",
    darkBottom: "#0e2638",
    darkTop: "#14344c",
    inkDark: "#7dd3fc",
    inkLight: "#0369a1",
    lightBottom: "#e0f2fe",
    lightTop: "#f0f9ff",
    tint: "rgba(2, 132, 199, 0.14)",
  },
  bbcsport: {
    accent: "#eab308",
    category: "Sports",
    group: "Sports",
    darkBottom: "#362b0a",
    darkTop: "#47390d",
    inkDark: "#fde047",
    inkLight: "#a16207",
    lightBottom: "#fef9c3",
    lightTop: "#fefce8",
    tint: "rgba(234, 179, 8, 0.14)",
  },
};

// Derived dynamically from outletThemes so adding an outlet updates tabs
// and filters everywhere without maintaining a separate list.
export const worldCategories: readonly WorldCategory[] = [
  "All",
  ...new Set(sources.map((source) => outletThemes[source].group)),
];

export function outletsInCategory(category: WorldCategory): readonly Outlet[] {
  return category === "All"
    ? sources
    : sources.filter((source) => outletThemes[source].group === category);
}

export function categoryOfOutlet(outlet: Outlet): WorldCategory {
  return outletThemes[outlet].group;
}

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
  imageStatus?: "ready" | "missing" | "unknown";
  alsoCoveredBy?: Outlet[];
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
      .map(([key, value]) => [key, value].map(encodeURIComponent).join("="));
    // This private list is also sorted on Hermes versions without toSorted.
    params.sort();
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

export interface OutletPrefs {
  muted: Outlet[];
  pinned: Outlet[];
}

export function parseOutletPrefs(raw: string | null): OutletPrefs {
  try {
    const parsed: { muted?: unknown; pinned?: unknown } = JSON.parse(
      raw ?? "{}"
    );
    const clean = (list: unknown) =>
      sources.filter((source) => Array.isArray(list) && list.includes(source));
    const muted = clean(parsed.muted);
    return {
      muted,
      pinned: clean(parsed.pinned).filter((source) => !muted.includes(source)),
    };
  } catch {
    return { muted: [], pinned: [] };
  }
}

export function worldHomeParams(
  profile: string,
  sort: HomeStorySort,
  prefs: OutletPrefs
) {
  return {
    home: "1",
    edition: "2",
    sort,
    profile,
    ...(prefs.muted.length ? { muted: prefs.muted.join(",") } : {}),
    ...(prefs.pinned.length ? { pinned: prefs.pinned.join(",") } : {}),
  };
}

export const worldLeadSlot = "world:lead";
const worldSpacing = 4;
export function needsHomeStories(posts: number, articles: number, bluesky = 0) {
  // Budget one additional slot for every four Bluesky threads. Both clients
  // can request the next edition before the last story has been rendered.
  return posts + bluesky >= (articles - 1) * worldSpacing;
}

export function homeSlots<T>(
  rows: readonly T[],
  articles: WorldEntry[],
  id: (row: T) => string,
  links: (row: T) => string[],
  end: (row: T) => boolean,
  createdAt?: (row: T) => string,
  source?: (row: T) => string,
  rankedStartId?: string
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
  let consecutive = 0;
  // The pull preview contains only posts. Keep news after the original
  // threads while still checking links in every newly admitted post.
  const first = rankedStartId
    ? Math.max(
        0,
        rows.findIndex((row) => id(row) === rankedStartId)
      )
    : 0;
  for (const row of first ? rows.slice(first) : rows) {
    if (!end(row)) {
      continue;
    }
    count += 1;
    consecutive = source?.(row) === "bluesky" ? consecutive + 1 : 0;
    const gap = slots.size ? worldSpacing : 3;
    if ((consecutive >= 2 || count >= gap) && eligible[slots.size]) {
      slots.set(id(row), eligible[slots.size]);
      count = 0;
      consecutive = 0;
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

export class WorldOrderChangedError extends Error {
  constructor() {
    super("Story order has changed. Refresh to continue.");
    this.name = "WorldOrderChangedError";
  }
}

// A successful cursor request can legitimately end with a null next cursor.
// A rebuilt head is checked separately before it can reach this point.
export function checkWorldCursor(
  previous: string | undefined,
  next: string | null
) {
  if (!previous || next === null) {
    return;
  }
  const [window, offset] = previous.split(".");
  const [newWindow, newOffset] = next.split(".");
  if (window !== newWindow || !(Number(newOffset) > Number(offset))) {
    throw new WorldOrderChangedError();
  }
}

function decodeWorldPage(response: Response): Promise<WorldPage> {
  if (response.status === 410) {
    throw new WorldOrderChangedError();
  }
  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Please wait before refreshing World."
        : "Couldn’t load World."
    );
  }
  return response.json();
}

// A 410 can be resumed only if rebuilding the head restores the same order.
// Never return that head as a continuation, even when it fits on one page.
export async function readWorldPage(
  load: (cursor?: string) => Promise<Response>,
  cursor?: string
): Promise<WorldPage> {
  let result = await load(cursor);
  if (cursor && result.status === 410) {
    await result.body?.cancel();
    const head = await decodeWorldPage(await load());
    if (
      !head.nextCursor ||
      head.nextCursor.split(".")[0] !== cursor.split(".")[0]
    ) {
      throw new WorldOrderChangedError();
    }
    result = await load(cursor);
  }
  const page = await decodeWorldPage(result);
  checkWorldCursor(cursor, page.nextCursor);
  return page;
}
