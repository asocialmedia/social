import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";

interface Visit {
  id: string;
  visitedAt: number;
}
type PostVisit = Visit &
  (
    | { source: "ASM" }
    | {
        source: "Lemmy";
        ref: string;
        communityId: string;
        scope: string;
        title: string;
      }
  );
interface CommunityHistory {
  viewer: string;
  communities: (Visit & { scope: string })[];
  posts: PostVisit[];
}

const empty: CommunityHistory = { viewer: "", communities: [], posts: [] };
const useHistory = create<CommunityHistory>(() => empty);

// Native community content and slugs are never stored in the visit trail.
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
            title: post.title.slice(0, 120),
            source: "Lemmy",
            communityId: community.id,
            ref: post.ref,
            scope,
          })
        : previous.posts,
    };
  });
}

export function recordNativeCommunityPost(
  viewer: string,
  post: {
    id: string;
    community?: { slug: string; mature?: boolean } | null;
    content?: string | null;
    explicitContent?: boolean;
    moderated?: boolean;
  }
) {
  if (
    !viewer ||
    !post.community?.slug ||
    post.community.mature ||
    post.explicitContent ||
    post.moderated
  ) {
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
        source: "ASM",
      }),
    };
  });
}

interface NativePreview {
  id: string;
  slug: string;
  title: string;
}

type ReadPreviews = (path: string, signal: AbortSignal) => Promise<Response>;

// The directory can stay mounted behind another screen or a closed sheet.
// Each presentation gets a separate request. An old response cannot supply
// text to a new viewer, policy scope or reopened panel.
export function useNativePostPreviews(
  history: CommunityHistory,
  scope: string,
  visible: boolean,
  read: ReadPreviews
) {
  const request = useMemo(() => {
    if (!visible || !history.viewer) {
      return null;
    }
    const params = new URLSearchParams();
    for (const visit of history.posts) {
      if (visit.source === "ASM") {
        params.append("postId", visit.id);
      }
    }
    return params.toString()
      ? {
          path: `/api/posts/history/communities?${params}`,
          viewer: history.viewer,
          scope,
        }
      : null;
  }, [history, scope, visible]);
  const [checked, setChecked] = useState<{
    request: NonNullable<typeof request>;
    posts: NativePreview[];
  } | null>(null);
  useEffect(() => {
    if (!request) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const response = await read(request.path, signal);
        if (!response.ok) {
          return;
        }
        const result = (await response.json()) as {
          viewer: string;
          posts: NativePreview[];
        };
        if (
          !signal.aborted &&
          result.viewer === request.viewer &&
          Array.isArray(result.posts)
        ) {
          setChecked({ request, posts: result.posts });
        }
      } catch {
        // Keep the history empty while offline or if access cannot be checked.
      }
    })();
    return () => controller.abort();
  }, [request, read]);
  return request && checked?.request === request ? checked.posts : [];
}

interface VisiblePost extends Visit {
  label: string;
  title: string;
  target: { source: "ASM"; slug: string } | { source: "Lemmy"; ref: string };
}

export function visibleCommunityHistory<
  T extends { id: string; nsfw: boolean; handle: string },
>(
  history: CommunityHistory,
  directory: T[],
  scope: string,
  previews: NativePreview[]
) {
  const byId = new Map(
    directory.filter((item) => !item.nsfw).map((item) => [item.id, item])
  );
  const byPost = new Map(previews.map((item) => [item.id, item]));
  const posts: VisiblePost[] = [];
  for (const visit of history.posts) {
    const { id, visitedAt } = visit;
    if (visit.source === "ASM") {
      const post = byPost.get(id);
      if (post) {
        posts.push({
          id,
          visitedAt,
          title: post.title,
          label: `a/${post.slug}`,
          target: { source: "ASM", slug: post.slug },
        });
      }
    } else {
      const community = byId.get(visit.communityId);
      if (community && visit.scope === scope) {
        posts.push({
          id,
          visitedAt,
          title: visit.title,
          label: community.handle,
          target: { source: "Lemmy", ref: visit.ref },
        });
      }
    }
  }
  return {
    communities: history.communities.flatMap((visit) => {
      const community = byId.get(visit.id);
      return community && visit.scope === scope
        ? [{ community, visitedAt: visit.visitedAt }]
        : [];
    }),
    posts: posts.slice(0, 5),
  };
}
