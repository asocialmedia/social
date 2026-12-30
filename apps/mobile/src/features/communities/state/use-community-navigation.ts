import { useNavigation, useRouter } from "expo-router";

import {
  communityReturnDepth,
  communityPostsHref,
  rememberCommunityPostsHref,
} from "../lib/community-section-links";

export function useCommunityNavigation(slug: string, viewerId?: string) {
  const navigation = useNavigation();
  const router = useRouter();
  return (href: `/a/${string}` = communityPostsHref(viewerId, slug)) => {
    const state = navigation.getState();
    const [path] = href.split("?");
    const depth = state
      ? communityReturnDepth(state.routes, state.index, slug, path)
      : 0;
    if (depth) {
      if (path === `/a/${slug}`) {
        rememberCommunityPostsHref(viewerId, slug, href);
      }
      router.dismiss(depth);
    } else {
      router.replace(href);
    }
  };
}
