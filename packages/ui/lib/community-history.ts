import { create } from "zustand";

interface Visit {
  id: string;
  visitedAt: number;
}
interface PostVisit extends Visit {
  label: string;
  title: string;
  target:
    | { source: "ASM"; slug: string }
    | { source: "Lemmy"; ref: string; communityId: string; scope: string };
}
interface CommunityHistory {
  viewer: string;
  communities: (Visit & { scope: string })[];
  posts: PostVisit[];
}

const empty: CommunityHistory = { viewer: "", communities: [], posts: [] };
const useHistory = create<CommunityHistory>(() => empty);

// Keep only this viewer's short, in-memory navigation trail. The target
// screens perform their own visibility checks whenever a shortcut is used.
export function useCommunityHistory(viewer?: string) {
  return useHistory((state) =>
    viewer && state.viewer === viewer ? state : empty
  );
}

function prepend<T extends Visit>(rows: T[], visit: T) {
  return [visit, ...rows.filter((row) => row.id !== visit.id)].slice(0, 12);
}

export function recordLemmyVisit(
  viewer: string,
  scope: string,
  community: { id: string; handle: string; nsfw: boolean },
  post?: { id: string; title: string; ref: string; nsfw: boolean }
) {
  if (!viewer || community.nsfw || post?.nsfw) {
    return;
  }
  const visitedAt = Date.now();
  useHistory.setState((state) => {
    const previous = state.viewer === viewer ? state : empty;
    return {
      viewer,
      communities: prepend(previous.communities, {
        id: community.id,
        scope,
        visitedAt,
      }),
      posts: post
        ? prepend(previous.posts, {
            id: post.id,
            visitedAt,
            label: community.handle,
            title: post.title.slice(0, 120),
            target: {
              source: "Lemmy",
              communityId: community.id,
              ref: post.ref,
              scope,
            },
          })
        : previous.posts,
    };
  });
}

export function recordNativeCommunityPost(
  viewer: string,
  post: {
    id: string;
    community?: { slug: string } | null;
    content?: string | null;
    explicitContent?: boolean;
    moderated?: boolean;
  }
) {
  const slug = post.community?.slug;
  if (!viewer || !slug || post.explicitContent || post.moderated) {
    return;
  }
  const visitedAt = Date.now();
  useHistory.setState((state) => {
    const previous = state.viewer === viewer ? state : empty;
    return {
      viewer,
      communities: previous.communities,
      posts: prepend(previous.posts, {
        id: post.id,
        visitedAt,
        label: `a/${slug}`,
        title: post.content?.trim().slice(0, 120) || "Community post",
        target: { source: "ASM", slug },
      }),
    };
  });
}

export function visibleCommunityHistory<
  T extends { id: string; nsfw: boolean },
>(
  history: CommunityHistory,
  directory: T[],
  scope: string,
  showNative: boolean
) {
  const byId = new Map(
    directory.filter((item) => !item.nsfw).map((item) => [item.id, item])
  );
  return {
    communities: history.communities.flatMap((visit) => {
      const community = byId.get(visit.id);
      return community && visit.scope === scope
        ? [{ community, visitedAt: visit.visitedAt }]
        : [];
    }),
    posts: history.posts
      .filter(({ target }) =>
        target.source === "ASM"
          ? showNative
          : target.scope === scope && byId.has(target.communityId)
      )
      .slice(0, 5),
  };
}
