import { authClient } from "@/features/auth/lib/auth-client";
import { fetchCommunitiesPage } from "@/features/communities/lib/communities-api";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { getApiBaseUrl } from "@/lib/network/api-env";

export function useJoinedCommunities(userId?: string) {
  const apiBase = getApiBaseUrl();
  return useProtocolResource(
    `community-directory:joined:${apiBase}:${userId}`,
    async () => {
      const cookie = await authClient.getCookie();
      if (!cookie) {
        return [];
      }
      const page = await fetchCommunitiesPage(
        { category: "all", query: "", cursor: null, joined: true },
        { apiBase, cookie }
      );
      return page.joined;
    },
    Boolean(userId),
    60_000,
    120_000
  );
}
