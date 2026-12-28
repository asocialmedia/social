import { worldRevision } from "@asm/ui/lib/world-stories";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "@/app/(main)/session-provider";
import { toast } from "@/lib/gooey-toast";
import kyInstance from "@/lib/ky";
import type { WorldStory } from "@/lib/world/stories";

export function useWorldBookmarks() {
  const { user } = useSession();
  return useQuery({
    queryKey: ["world-bookmarks", user?.id],
    enabled: Boolean(user),
    queryFn: () =>
      kyInstance.get("/api/world/bookmarks?edition=2").json<WorldStory[]>(),
    staleTime: 30_000,
  });
}

export function useWorldBookmarkKeys() {
  const { user } = useSession();
  return useQuery({
    queryKey: ["world-bookmarks", user?.id, "keys"],
    enabled: Boolean(user),
    queryFn: () =>
      kyInstance.get("/api/world/bookmarks?keys=1").json<string[]>(),
    staleTime: 30_000,
  });
}

export function useSaveStory(story: WorldStory, saved: boolean) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const endpoint = story.hnId
        ? `/api/hackernews/${story.hnId}/bookmark`
        : `/api/world/bookmarks?key=${story.key}${worldRevision(story)}`;
      const response = await fetch(endpoint, {
        method: saved ? "DELETE" : "POST",
      });
      if (!response.ok) {
        throw new Error("Bookmark failed");
      }
    },
    onSuccess: async () => {
      const queries = story.hnId
        ? ["hn-bookmarks", "hn-bookmark-states", "hn-bookmark"]
        : ["world-bookmarks"];
      await Promise.all(
        [...queries, "bookmark-count"].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      );
    },
    onError: () =>
      toast({
        title: "Couldn’t update bookmark",
        description: "Refresh the feed and try again.",
        variant: "destructive",
      }),
  });
}
