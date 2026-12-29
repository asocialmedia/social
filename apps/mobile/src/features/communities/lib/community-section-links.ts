import {
  communityFeedSearchParams,
  readCommunityFeedSelection,
} from "@asm/db/communities";
import type { CommunityPostFilters } from "@asm/db/communities";

// Native port of web's use-community-section-links +
// community-section-store
// (apps/web/src/hooks/use-community-section-links.ts,
// apps/web/src/store/community-section-store.ts) without zustand: the
// last-visited section hrefs per (viewer, community) scope, bounded to the 32
// most recent scopes like web. The Posts tab deep-links back to the
// last-visited chat channel, and Chat-side Posts buttons restore the stored
// posts href (with its feed filters) instead of the bare community root.
const MAX_SECTION_SCOPES = 32;

interface SectionLocation {
  chatHref?: `/a/${string}`;
  postsHref?: `/a/${string}`;
}

const locations = new Map<string, SectionLocation>();

export function communitySectionScope(
  viewerId: string | undefined,
  slug: string
): string {
  return JSON.stringify([viewerId ?? "guest", slug]);
}

function rememberSection(scope: string, location: SectionLocation): void {
  const previous = locations.get(scope);
  const next = { ...previous, ...location };
  if (
    previous?.chatHref === next.chatHref &&
    previous?.postsHref === next.postsHref
  ) {
    return;
  }
  locations.delete(scope);
  locations.set(scope, next);
  if (locations.size > MAX_SECTION_SCOPES) {
    const oldest = locations.keys().next();
    if (!oldest.done) {
      locations.delete(oldest.value);
    }
  }
}

export function rememberCommunityChatHref(
  viewerId: string | undefined,
  slug: string,
  href: `/a/${string}`
): void {
  rememberSection(communitySectionScope(viewerId, slug), { chatHref: href });
}

export function rememberCommunityPostsHref(
  viewerId: string | undefined,
  slug: string,
  href: `/a/${string}`
): void {
  rememberSection(communitySectionScope(viewerId, slug), { postsHref: href });
}

export function communityPostsHref(
  viewerId: string | undefined,
  slug: string
): `/a/${string}` {
  return (
    locations.get(communitySectionScope(viewerId, slug))?.postsHref ??
    `/a/${slug}`
  );
}

export function communityRouteSelection(
  params: Record<string, string | string[] | undefined>
) {
  return readCommunityFeedSelection({
    get(key) {
      const value = params[key];
      return (Array.isArray(value) ? value[0] : value) ?? null;
    },
  });
}

export function communityFeedViewHref(
  viewerId: string | undefined,
  slug: string,
  type: CommunityPostFilters["type"]
): `/a/${string}` {
  const [, search] = communityPostsHref(viewerId, slug).split("?");
  const selection = readCommunityFeedSelection(new URLSearchParams(search));
  const query = communityFeedSearchParams({ ...selection, type }).toString();
  return `/a/${slug}${query ? `?${query}` : ""}`;
}

export function communityChatHref(
  viewerId: string | undefined,
  slug: string,
  channelId?: string | null
): `/a/${string}` {
  if (channelId) {
    return `/a/${slug}/chat/${channelId}`;
  }
  return (
    locations.get(communitySectionScope(viewerId, slug))?.chatHref ??
    `/a/${slug}/chat`
  );
}

export function defaultCommunityChatChannel<T extends { slug: string }>(
  channels: readonly T[]
) {
  return channels.find((channel) => channel.slug === "general") ?? channels[0];
}

export function drawerChatHref(
  viewerId: string | undefined,
  slug: string,
  channels: readonly { id: string; slug: string }[],
  current?: string
): `/a/${string}` {
  const remembered = communityChatHref(viewerId, slug, current);
  if (
    !channels.length ||
    channels.some((channel) => remembered === `/a/${slug}/chat/${channel.id}`)
  ) {
    return remembered;
  }
  return communityChatHref(
    viewerId,
    slug,
    defaultCommunityChatChannel(channels)?.id
  );
}

// Only unwind the current community. A deep link can sit above a different feed.
export function communityReturnDepth(
  routes: readonly { name: string; params?: object }[],
  index: number,
  slug: string,
  target: string
) {
  for (let i = index - 1; i >= 0; i -= 1) {
    const route = routes[i];
    if (
      !route?.params ||
      !("slug" in route.params) ||
      route.params.slug !== slug
    ) {
      break;
    }
    if (route.name === "a/[slug]") {
      return target === `/a/${slug}` ? index - i : 0;
    }
    if (!route.name.startsWith("a/[slug]/chat")) {
      break;
    }
    if (
      route.name === "a/[slug]/chat/[channel-id]" &&
      "channel-id" in route.params &&
      target === `/a/${slug}/chat/${route.params["channel-id"]}`
    ) {
      return index - i;
    }
  }
  return 0;
}
