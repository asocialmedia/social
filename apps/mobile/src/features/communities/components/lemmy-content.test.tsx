import { expect, mock, test } from "bun:test";

import type { LemmyCommentPreview } from "@asm/protocols/contracts";
import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const controls = new Map<string, () => void>();
function Surface({
  children,
  accessibilityLabel,
  accessibilityHint,
  disabled,
  onPress,
  accessibilityRole,
  accessibilityState,
}: {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  disabled?: boolean;
  onPress?: () => void;
  accessibilityRole?: string;
  accessibilityState?: { selected?: boolean };
}) {
  const action = accessibilityLabel ?? accessibilityHint;
  if (action && onPress && !disabled) {
    controls.set(action, onPress);
  }
  return (
    <span
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-disabled={disabled || undefined}
      aria-selected={accessibilityState?.selected}
    >
      {children}
    </span>
  );
}

let viewportWidth = 400;
mock.module("react-native", () => ({
  Text: Surface,
  View: Surface,
  Pressable: Surface,
  ScrollView: Surface,
  Platform: { OS: "android" },
  StyleSheet: { absoluteFill: {}, create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: viewportWidth, fontScale: 1 }),
}));
mock.module("@/lib/interaction/haptics", () => ({ haptic: mock() }));
const push = mock();
mock.module("expo-router", () => ({ useRouter: () => ({ push }) }));
let previewResponse: LemmyCommentPreview | null = null;
const previewRead = mock();
mock.module("@/features/communities/state/use-lemmy", () => ({
  useScopedLemmy: (_viewer: unknown, request: unknown, enabled: boolean) => {
    if (enabled) {
      previewRead(request);
    }
    return { data: enabled ? previewResponse : undefined };
  },
}));
mock.module("@/assets/images/error.png", () => ({
  default: { uri: "ASM illustration" },
}));
mock.module("expo-linear-gradient", () => ({
  LinearGradient: ({ colors }: { colors: string[] }) => (
    <span data-colors={colors.join(",")} />
  ),
}));
mock.module("react-native-reanimated", () => ({ default: { View: Surface } }));
mock.module("@/components/feedback/use-skeleton-pulse", () => ({
  useSkeletonPulse: () => 0.6,
}));
mock.module("@/features/feed/components/feed-skeleton", () => ({
  FeedSkeleton: () => <span>Feed placeholders</span>,
}));
mock.module("lucide-react-native", () => ({
  Activity: Surface,
  Users: Surface,
  Repeat2: Surface,
  Share2: Surface,
  ArrowUp: Surface,
  ArrowBigDown: Surface,
  ArrowBigUp: Surface,
  ChevronLeft: Surface,
  ChevronRight: Surface,
  BookOpen: Surface,
  ChevronDown: Surface,
  Clock: () => <span>Sort icon</span>,
  Flame: () => <span>Sort icon</span>,
  TrendingUp: () => <span>Sort icon</span>,
  ExternalLink: Surface,
  X: Surface,
  ArrowUpRight: Surface,
  Play: Surface,
  MessageCircle: Surface,
  MessageSquare: Surface,
}));
mock.module("react-native-svg", () => ({
  default: Surface,
  Rect: Surface,
  Svg: Surface,
  Path: ({ d, fill }: { d: string; fill: string }) => {
    if (d === lemmyIconPath && fill === "#ffffff") {
      return <span>Lemmy logo</span>;
    }
    return d.includes(" A ") ? <span>Eddie rail</span> : null;
  },
}));
mock.module("@/assets/images/asm.png", () => ({
  default: { uri: "ASM logo" },
}));
mock.module("@/features/messages/lib/message-recipes", () => ({
  chip3d: () => ({}),
}));
mock.module("@/components/surface/recipes", () => ({
  panel3d: () => ({}),
  themeText: () => ({ foreground: "black", muted: "gray" }),
  metaChip: () => ({}),
  btnSurface: () => ({ resting: { colors: ["gray", "white"], shadows: "" } }),
  btnGray: () => ({
    resting: { colors: ["gray", "white"], shadows: "", text: "black" },
  }),
  ORANGE_GRADIENT: ["orange", "red"],
  orangeSurfaceShadows: () => "",
}));
mock.module("@/components/surface/motion-modal", () => ({
  MotionModal: Surface,
}));
mock.module("react-native-safe-area-context", () => ({
  SafeAreaView: Surface,
}));
mock.module("@shopify/flash-list", () => ({
  useMappingHelper: () => ({ getMappingKey: (key: string) => key }),
  useRecyclingState: () => [false, mock()],
}));
mock.module("@/features/feed/components/site-icon", () => ({
  SiteIcon: () => {
    throw new Error("Unexpected external icon lookup");
  },
}));
mock.module("@/components/surface/sidebar-button", () => ({
  SidebarButton: Surface,
}));
mock.module("@/components/surface/icon-button-3d", () => ({
  IconButton3D: (props: {
    accessibilityLabel: string;
    disabled?: boolean;
    inset?: boolean;
    onPress: () => void;
  }) => (
    <Surface {...props}>
      <span data-inset={props.inset}>{props.accessibilityLabel}</span>
    </Surface>
  ),
}));
mock.module("@/features/network/components/network-panels/panel-ui", () => ({
  CountChip: ({ label }: { label: string }) => <span>{label}</span>,
}));
mock.module("@/components/avatar/user-avatar", () => ({
  UserAvatar: ({ seed, size }: { seed: string; size: number }) => (
    <span data-avatar={seed} data-size={size} />
  ),
}));
mock.module("@/features/feed/lib/feed-types", () => ({
  formatRelativeDate: () => "2h",
}));
const close = mock();
const sourceActions = new Map<string, () => void>();
mock.module("@/features/feed/components/feed-source-menu", () => ({
  SourceMenu: ({
    label,
    children,
  }: {
    label: string;
    children: (close: () => void) => ReactNode;
  }) => <span aria-label={label}>{children(close)}</span>,
  SourceRow: ({
    label,
    selected,
    onPress,
  }: {
    label: string;
    selected: boolean;
    onPress: () => void;
  }) => {
    sourceActions.set(label, onPress);
    return <span aria-selected={selected}>{label}</span>;
  },
}));
mock.module("expo-image", () => ({
  Image: ({ source }: { source: { uri: string } }) => <span>{source.uri}</span>,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/auth/lib/auth-client", () => ({ authClient: {} }));
let signedIn = false;
const openWithContext = mock();
mock.module("@/components/feedback/toast", () => ({ toast: mock() }));
mock.module("@/features/network/lib/network-api", () => ({
  networkRequest: mock(),
}));
mock.module("@/features/feed/components/share-sheet", () => ({
  ArticleShareSheet: Surface,
}));
mock.module("@/features/feed/components/post-actions", () => ({
  BookmarkAction: ({ active }: { active: boolean }) => (
    <span>{active ? "Remove bookmark" : "Bookmark"}</span>
  ),
  CountButton: ({
    count,
    label,
    onPress,
  }: {
    count: number;
    label: string;
    onPress?: () => void;
  }) => (
    <Surface accessibilityLabel={label} onPress={onPress}>
      {count}
    </Surface>
  ),
  ShareButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <Surface accessibilityLabel={label} onPress={onPress} />
  ),
}));
mock.module("@/features/composer/state/composer-store", () => ({
  useComposerStore: { getState: () => ({ openWithContext }) },
}));
mock.module("@/features/auth/state/session", () => ({
  useSessionContext: () => ({ user: signedIn ? { id: "viewer" } : null }),
}));
mock.module("@/lib/network/api-env", () => ({
  getApiBaseUrl: () => "https://asm.test",
}));
mock.module("@/features/home/components/profile-utils", () => ({
  hostLabel: (url: string) => new URL(url).hostname,
}));
const openExternalUrl = mock();
mock.module("@/lib/interaction/open-url", () => ({ openExternalUrl }));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Surface,
  SettingsButton: ({
    label,
    ...rest
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <Surface accessibilityLabel={label} {...rest}>
      {label}
    </Surface>
  ),
}));

const { LemmyImage, LemmyText, LemmyMatureNotice } =
  await import("./lemmy-content");

test("native Markdown stays text, names external destinations and never mounts inline media", () => {
  const html = renderToStaticMarkup(
    <LemmyText text="**A** <ScRiPt defer>alert(1)</script> [article](https://example.org/story) ![alt](https://tracker.org/pixel) [unsafe](javascript:bad)" />
  );
  expect(html).toContain("&lt;ScRiPt defer&gt;");
  expect(html).toContain("article (example.org)");
  expect(html.match(/role="link"/gu)).toHaveLength(1);
  expect(html).not.toMatch(/<script\b|tracker\.org|javascript:/iu);
});

test("the reveal notice suppresses private descendants and guest images require the ASM proxy", () => {
  const html = renderToStaticMarkup(
    <>
      <LemmyMatureNotice mature>
        <LemmyText text="Private content" />
      </LemmyMatureNotice>
      <LemmyImage explicit path="/api/media/lemmy?ref=private" style={{}} />
      <LemmyImage
        explicit={false}
        path="https://tracker.org/image"
        style={{}}
      />
      <LemmyImage
        explicit={false}
        path="/api/media/lemmy?ref=public"
        style={{}}
      />
    </>
  );
  expect(html).toContain("Show content");
  expect(html).toContain("https://asm.test/api/media/lemmy?ref=public");
  expect(html).not.toMatch(/private|tracker.org/iu);
});

const { CommunitySourceMenu, CommunitySourceBadge } =
  await import("./community-source");
const { CommunityDetailHeader } = await import("./community-detail-header");

test("community actions follow the name and membership details below the avatar", () => {
  const html = renderToStaticMarkup(
    <CommunityDetailHeader
      accentColor="ember"
      avatar="Avatar"
      banner="Banner"
      name="General"
      handle="a/general"
      actions="Create post"
    >
      4 members
    </CommunityDetailHeader>
  );
  let text = "";
  new HTMLRewriter()
    .onDocument({
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(html);
  expect(text.trim()).toBe("BannerAvatarGenerala/general4 membersCreate post");
});

const { LemmyCommunityCard, LemmyCommunityHeader } =
  await import("./lemmy-community-card");
const { LemmyPostCard, LemmyReply } = await import("./lemmy-post");
const { LemmySidebarCards, LemmySidebarButton } =
  await import("./lemmy-sidebar");

test("community picker uses Home menu rows, highlights the current source and closes on selection", () => {
  const onChange = mock();
  const html = renderToStaticMarkup(
    <CommunitySourceMenu source="asm" onChange={onChange} />
  );
  expect(html).toContain('aria-label="Community source, ASM"');
  expect([...sourceActions.keys()]).toEqual(["All", "ASM", "Lemmy"]);
  expect(html).toContain('aria-selected="true">ASM');
  sourceActions.get("Lemmy")?.();
  expect(onChange).toHaveBeenCalledWith("lemmy");
  expect(close).toHaveBeenCalledTimes(1);
  expect(renderToStaticMarkup(<CommunitySourceBadge source="asm" />)).toContain(
    "ASM logo"
  );
});

const community = {
  id: "https://example.org/c/art",
  ref: "opaque-ref",
  title: "Artists",
  handle: "!art@example.org",
  description: "Hidden rules",
  category: "art",
  banner: "/api/media/lemmy?ref=banner",
  icon: "/api/media/lemmy?ref=icon",
  subscribers: 1200,
  posts: 42,
  activeMonthly: 126,
  nsfw: false,
};

test("Lemmy uses the native community toolbar and keeps external counts and read actions distinct", () => {
  const html = renderToStaticMarkup(
    <>
      <LemmyCommunityHeader
        onOpenSidebar={mock()}
        community={community}
        sort="active"
        onSort={mock()}
      />
      <LemmyPostCard
        matureCommunity={false}
        post={{
          id: "https://example.org/post/1",
          ref: "post-ref",
          title: "New artwork",
          author: "@artist@example.org",
          body: "Painting",
          published: "2026-01-01",
          url: null,
          image: null,
          linkTitle: null,
          linkDescription: null,
          score: 7,
          comments: 3,
          nsfw: false,
        }}
      />
    </>
  );
  for (const label of [
    "Lemmy logo",
    "Visit on Lemmy",
    community.handle,
    "1.2k subscribers",
    "Open on example.org",
    "About and rules",
    "Active",
    "Hot",
    "New",
    "Top",
    "@artist@example.org",
    "7 points",
    "3 comments",
  ]) {
    expect(html).toContain(label);
  }
  expect(html).not.toContain("active this month");
  expect(html).toContain('data-avatar="@artist@example.org" data-size="36"');
  expect(html).toMatch(
    /New artwork.*Painting.*7 points.*3 comments.*Open on example.org/u
  );
  controls.get("Open on example.org")?.();
  expect(openExternalUrl).toHaveBeenCalledWith("https://example.org/post/1");
  expect(html.match(/aria-label="Visit on Lemmy"/gu)).toHaveLength(1);
  expect(html).toContain('data-colors="#000000,#000000"');
  expect(html).not.toContain("Open original community");
  controls.get("Visit on Lemmy")?.();
  expect(openExternalUrl).toHaveBeenCalledWith(community.id);
  expect(html.match(/role="tab"/gu)).toHaveLength(4);
  expect(html.match(/role="tab"[^>]*aria-selected="true"/gu)).toHaveLength(1);
  expect(html).not.toMatch(/read.only|join|aura|members|vote|amplify/iu);
});

test("Lemmy uses text-only sorts with About and rules after the tabs", () => {
  controls.clear();
  const onSort = mock();
  const openSidebar = mock();
  const html = renderToStaticMarkup(
    <LemmyCommunityHeader
      community={community}
      onOpenSidebar={openSidebar}
      onSort={onSort}
      sort="hot"
    />
  );
  expect(html).not.toContain("Sort icon");
  expect(html).toMatch(
    /Active.*aria-selected="true".*Hot.*New.*Top.*About and rules/u
  );
  expect(html).toContain('aria-label="About and rules"');
  controls.get("About and rules")?.();
  expect(openSidebar).toHaveBeenCalledTimes(1);
  controls.get("Top")?.();
  expect(onSort).toHaveBeenCalledWith("top");
});

test("mature discovery cards retain the Lemmy mark but omit media and description", () => {
  const html = renderToStaticMarkup(
    <LemmyCommunityCard community={{ ...community, nsfw: true }} />
  );
  expect(html).toContain("Lemmy logo");
  expect(html).toContain("18+");
  expect(html).not.toMatch(/Hidden rules|api\/media|read.only/iu);
});

test("the shared post link embed uses supplied metadata without a site icon lookup or repeated source tag", () => {
  const html = renderToStaticMarkup(
    <LemmyPostCard
      matureCommunity={false}
      post={{
        id: "https://example.org/post/1",
        ref: "post-ref",
        title: "New artwork",
        author: "@artist@example.org",
        body: "Painting",
        published: "2026-01-01",
        url: "https://article.example.org/ink",
        image: "/api/media/lemmy?ref=thumbnail",
        linkTitle: "Painting with ink",
        linkDescription: "An illustrated guide",
        score: 7,
        comments: 3,
        nsfw: false,
      }}
    />
  );
  expect(html).toContain("article.example.org");
  expect(html).toContain("Painting with ink");
  expect(html).toContain("An illustrated guide");
  expect(html).toContain("https://asm.test/api/media/lemmy?ref=thumbnail");
  expect(html).not.toMatch(
    /Lemmy logo|>Lemmy<|api\/link-preview|api\/site-icon/u
  );
});

test("nested Eddie rows use rail connectors, safe Markdown and no local controls", () => {
  const comment = {
    id: "https://example.org/comment/1",
    author: "@artist@example.org",
    body: "Parent comment",
    published: "2026-01-01",
    depth: 0,
    score: 1,
  };
  const html = renderToStaticMarkup(
    <LemmyReply
      isLast
      node={{
        comment,
        replies: [
          {
            comment: {
              ...comment,
              id: "https://example.org/comment/2",
              depth: 1,
              body: "**Child comment** ![pic](https://tracker.org/a)",
            },
            replies: [],
          },
        ],
      }}
    />
  );
  expect(html).toContain("Eddie rail");
  expect(html).toContain("Parent comment");
  expect(html).toContain("Child comment");
  expect(html).not.toMatch(/reply|vote|aura|tracker.org|button|Lemmy logo/iu);
});

test("the About and Rules cards keep community metadata separate and replace the drawer button on tablets", () => {
  const html = renderToStaticMarkup(
    <LemmySidebarCards
      community={{
        ...community,
        description: "An art group\n## Rules\n1. Be kind\n2. Credit artists",
      }}
    />
  );
  expect(html).toContain('role="header">About');
  expect(html).toContain('role="header">Rules');
  expect(html).toContain("An art group");
  expect(html).toContain(community.title);
  expect(html).toContain(community.handle);
  expect(html).toContain("Active this month");
  expect(html).toContain("Be kind");
  expect(html).toContain("Credit artists");
  expect(
    renderToStaticMarkup(<LemmySidebarCards community={community} />)
  ).not.toContain('role="header">Rules');
  viewportWidth = 900;
  try {
    expect(renderToStaticMarkup(<LemmySidebarButton onOpen={mock()} />)).toBe(
      ""
    );
  } finally {
    viewportWidth = 400;
  }
});

test("the Lemmy drawer keeps long bios and multi-line rules compact and respects the age gate", () => {
  const details = (
    <LemmySidebarCards
      community={{
        ...community,
        description: `${"Art and illustration. ".repeat(20)}\n## Rules\n1. Credit artists\nInclude the artist's name.\n2. Be kind`,
      }}
    />
  );
  const html = renderToStaticMarkup(details);
  expect(html).toContain("Show more");
  expect(html).toContain("Credit artists");
  expect(html).toContain("Be kind");
  expect(html).not.toContain("Include the artist");
  expect(html).toContain("https://asm.test/api/media/lemmy?ref=banner");
  expect(html).toContain("https://asm.test/api/media/lemmy?ref=icon");
  const gated = renderToStaticMarkup(
    <LemmyMatureNotice mature header="Go back">
      {details}
    </LemmyMatureNotice>
  );
  expect(gated).toContain("Go back");
  expect(gated).toContain("Show content");
  expect(gated).not.toMatch(/Credit artists|api\/media|@example.org/u);
});

const { LemmyPagination } = await import("./lemmy-pagination");
const { CommunityFeedSkeleton } = await import("./community-feed-skeleton");

test("blocked destinations cannot create a visit control and the loading view uses skeletons", () => {
  const html = renderToStaticMarkup(
    <LemmyCommunityHeader
      onOpenSidebar={mock()}
      community={{ ...community, id: "http://127.0.0.1/" }}
      sort="active"
      onSort={mock()}
    />
  );
  expect(html).not.toContain("Visit on Lemmy");
  const loading = renderToStaticMarkup(<CommunityFeedSkeleton />);
  expect(loading).toContain('role="progressbar"');
  expect(loading).toContain("Feed placeholders");
});

test("numbered navigation marks the current page and enables only known cursors", () => {
  const onPage = mock();
  controls.clear();
  const html = renderToStaticMarkup(
    <LemmyPagination page={2} lastKnown={3} onPage={onPage} />
  );
  expect(html.match(/aria-selected="true"/gu)).toHaveLength(1);
  expect([...controls.keys()]).toEqual([
    "Previous page",
    "Page 1",
    "Page 3",
    "Next page",
  ]);
  controls.get("Page 1")?.();
  expect(onPage).toHaveBeenCalledWith(1);
  controls.get("Next page")?.();
  expect(onPage).toHaveBeenCalledWith(3);
  controls.clear();
  renderToStaticMarkup(
    <LemmyPagination page={1} lastKnown={1} onPage={onPage} />
  );
  expect(controls.size).toBe(0);
});

const { LemmyDirectoryNotice } = await import("./lemmy-directory-notice");

test("directory failures keep a compact, retryable notice with accurate partial and empty copy", () => {
  const retry = mock();
  const partial = renderToStaticMarkup(
    <LemmyDirectoryNotice
      loading={false}
      unavailable={false}
      hasMatches
      onRetry={retry}
    />
  );
  expect(partial).toContain("ASM illustration");
  expect(partial).toContain("Some communities didn’t load");
  expect(partial).toContain(
    "You can still browse the Lemmy communities below."
  );
  controls.get("Retry")?.();
  expect(retry).toHaveBeenCalledTimes(1);
  const unavailable = renderToStaticMarkup(
    <LemmyDirectoryNotice
      loading
      unavailable
      hasMatches={false}
      onRetry={retry}
    />
  );
  expect(unavailable).not.toContain("communities below");
  expect(unavailable).toContain("Retrying…");
  expect(controls.has("Retrying…")).toBe(false);
});

const previewPost = {
  id: "https://example.org/post/9",
  ref: "post-9",
  title: "Thoughts",
  author: "@artist@example.org",
  body: "",
  published: "2026-01-01",
  url: null,
  image: null,
  linkTitle: null,
  linkDescription: null,
  score: 2,
  comments: 4,
  nsfw: false,
};

function previewCard({
  visible = true,
  detail = false,
  comments = 4,
  mature = false,
  explicit = false,
} = {}) {
  return (
    <LemmyPostCard
      detail={detail}
      post={{ ...previewPost, comments }}
      matureCommunity={mature}
      preview={{
        visible,
        viewer: { user: null, isPending: false, scope: "test", explicit },
      }}
    />
  );
}

test("only eligible visible feed rows request two top-level text previews, with a tap through to the discussion", () => {
  previewRead.mockClear();
  previewResponse = {
    postId: previewPost.id,
    nsfw: false,
    comments: ["First <ScRiPt defer>", "Nested", "Second", "Third"].map(
      (body, index) => ({
        body,
        depth: index === 1 ? 1 : 0,
        author: `@user${index}@example.org`,
        score: 4 - index,
        id: String(index),
        published: "2026-01-01",
      })
    ),
  };
  for (const card of [
    previewCard({ visible: false }),
    previewCard({ detail: true }),
    previewCard({ comments: 0 }),
    previewCard({ mature: true }),
    <LemmyMatureNotice key="hidden" mature>
      {previewCard({ explicit: true, mature: true })}
    </LemmyMatureNotice>,
  ]) {
    expect(renderToStaticMarkup(card)).not.toContain("First");
  }
  expect(previewRead).not.toHaveBeenCalled();
  const html = renderToStaticMarkup(previewCard());
  expect(previewRead).toHaveBeenCalledWith({ kind: "preview", post: "post-9" });
  expect(html).toContain("Top comments");
  expect(html).toContain('data-avatar="@user0@example.org" data-size="24"');
  expect(html).toContain("· 4 points");
  expect(html).toContain("First &lt;ScRiPt defer&gt;");
  expect(html).toContain("@user0@example.org");
  expect(html).toContain("Second");
  expect(html).not.toMatch(/Nested|Third|<script\b/iu);
  controls.get("Open the full discussion")?.();
  expect(push).toHaveBeenCalledWith({
    pathname: "/communities/lemmy",
    params: { post: "post-9" },
  });
  previewResponse = { ...previewResponse, nsfw: true };
  expect(renderToStaticMarkup(previewCard({ explicit: true }))).not.toContain(
    "First"
  );
  expect(
    renderToStaticMarkup(previewCard({ explicit: true, mature: true }))
  ).toContain("First");
  previewResponse = { ...previewResponse, postId: "other", nsfw: false };
  expect(renderToStaticMarkup(previewCard())).not.toContain("First");
  previewResponse = null;
  expect(renderToStaticMarkup(previewCard())).not.toMatch(
    /Retry|error|First/iu
  );
});

test("post detail uses the full text and original link without a redundant discussion link", () => {
  const html = renderToStaticMarkup(previewCard({ detail: true }));
  expect(html).toContain("Thoughts");
  expect(html).toContain("Open on example.org");
  expect(html).not.toContain("4 comments");
  expect(html).not.toContain("Top comments");
});

test("Share is separate from posting a public Lemmy card on ASM", () => {
  const guest = renderToStaticMarkup(previewCard());
  expect(guest).toContain('aria-label="Share"');
  expect(guest).not.toContain("Post on asocialmedia");
  signedIn = true;
  try {
    expect(renderToStaticMarkup(previewCard({ mature: true }))).not.toMatch(
      /Post on asocialmedia|aria-label="Share"/u
    );
    const card = renderToStaticMarkup(previewCard({ comments: 1 }));
    expect(card).toMatch(
      /aria-label="Lemmy score, 2 points".*aria-label="1 comment".*aria-label="Post on asocialmedia".*aria-label="Share".*aria-label="Open on example.org"/u
    );
    controls.get("1 comment")?.();
    expect(push).toHaveBeenCalledWith({
      pathname: "/communities/lemmy",
      params: { post: previewPost.ref },
    });
    controls.get("Share")?.();
    expect(openWithContext).not.toHaveBeenCalled();
    controls.get("Post on asocialmedia")?.();
    expect(openWithContext).toHaveBeenCalledWith({
      kind: "lemmy",
      source: {
        url: previewPost.id,
        title: previewPost.title,
        author: previewPost.author,
        community: "example.org",
      },
    });
  } finally {
    signedIn = false;
  }
});

test.each([false, true])(
  "Lemmy shows one bookmark beside the author above the title, detail=%s",
  (detail) => {
    const html = renderToStaticMarkup(
      <LemmyPostCard
        detail={detail}
        post={{ ...previewPost, bookmarkId: "saved", score: -3 }}
        matureCommunity={false}
      />
    );
    expect(html).toContain(
      'aria-label="Lemmy score, -3 points" aria-disabled="true"'
    );
    expect(html).toMatch(/@artist@example\.org.*Remove bookmark.*Thoughts/u);
    expect(html.match(/Remove bookmark/gu)).toHaveLength(1);
  }
);

test("the editor shows the Lemmy source and a removable card without a raw URL", async () => {
  const { CommunityContextPreview } =
    await import("@/features/composer/components/community-context-preview");
  const remove = mock();
  const html = renderToStaticMarkup(
    <CommunityContextPreview
      draft={{
        text: "",
        tags: [],
        mentions: [],
        lemmyShare: {
          url: previewPost.id,
          title: previewPost.title,
          author: previewPost.author,
          community: "!games@example.org",
        },
      }}
      onClear={remove}
    />
  );
  expect(html).toContain(previewPost.title);
  expect(html).toContain(previewPost.author);
  expect(html).toContain("!games@example.org");
  expect(html).not.toContain(previewPost.id);
  controls.get("Remove Lemmy post")?.();
  expect(remove).toHaveBeenCalledTimes(1);
});
