import { readCommunityFeedSelection } from "@asm/db/communities";
import { useCallback, useEffect, useRef, useState } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { fetchCommunityPosts } from "@/features/communities/lib/communities-api";
import { fetchFeedPage } from "@/features/feed/lib/feed-api";
import { normalizePostsData } from "@/features/feed/lib/feed-types";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { appendRelatedPage, initialRelatedPages } from "./related-pages";

export function useRelatedPages(
  id: string | undefined,
  slug: string | undefined,
  viewer: string | undefined
) {
  const network = useNetworkSettings();
  const showExplicit = Boolean(
    viewer && network.ready && network.settings.preferences.showExplicitContent
  );
  const key = JSON.stringify([
    id,
    slug,
    viewer,
    network.scope,
    network.locale,
    showExplicit,
  ]);
  const [state, setState] = useState(() => ({
    key,
    pages: initialRelatedPages(Boolean(slug)),
    status: "idle",
  }));
  if (state.key !== key) {
    setState({
      key,
      pages: initialRelatedPages(Boolean(slug)),
      status: "idle",
    });
  }
  const inflight = useRef<symbol | null>(null);
  const active = useRef(key);
  useEffect(() => {
    active.current = key;
    return () => {
      active.current = "";
      inflight.current = null;
    };
  }, [key]);
  const load = useCallback(async () => {
    if (
      !id ||
      !network.ready ||
      state.pages.done ||
      inflight.current ||
      key !== state.key ||
      active.current !== key
    ) {
      return;
    }
    const token = Symbol("related page");
    inflight.current = token;
    setState({ ...state, status: "loading" });
    try {
      const options = {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      };
      if (inflight.current !== token) {
        return;
      }
      let { pages } = state;
      for (let i = 0; i < 3; i += 1) {
        const community = slug && pages.communityPages > 0;
        // oxlint-disable-next-line no-await-in-loop -- each page determines the next source and cursor
        const page = await (community
          ? fetchCommunityPosts(slug, pages.cursor, options, "new", {
              ...readCommunityFeedSelection(new URLSearchParams()),
              rating: showExplicit ? "all" : "safe",
            }).catch(() => ({
              posts: [],
              nextCursor: null,
            }))
          : fetchFeedPage("personalized", pages.cursor, {
              ...options,
              network: network.request,
            }));
        if (inflight.current !== token) {
          return;
        }
        pages = appendRelatedPage(
          pages,
          { ...page, posts: normalizePostsData(page.posts) },
          id,
          showExplicit
        );
        if (pages.done || pages.posts.length > state.pages.posts.length) {
          break;
        }
      }
      setState({ key, pages, status: "ready" });
    } catch {
      if (inflight.current === token) {
        setState({ ...state, status: "error" });
      }
    }
    if (inflight.current === token) {
      inflight.current = null;
    }
  }, [id, key, network.ready, network.request, showExplicit, slug, state]);
  useEffect(() => {
    if (state.status === "idle") {
      queueMicrotask(() => {
        void load();
      });
    }
  }, [load, state.status]);
  if (!network.ready && network.error) {
    return { ...state, status: "error", load: network.refetch };
  }
  return { ...state, load };
}
