"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import {
  externalProvider,
  externalCommentPageSchema,
  mixedExternalPostSchema,
} from "@asm/protocols/discovery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { useSession } from "@/app/(main)/session-provider";
import {
  cachedExternalPost,
  isExternalViewerQuery,
} from "@/lib/protocols/external-cache";
import { readProtocolResource } from "@/lib/protocols/read-resource";

import { refreshDiscussionHead } from "./discussion-head";

export async function readExternalPost(
  uri: string,
  signal: AbortSignal,
  {
    includeDiscussion = false,
    quotedBy,
    preview = false,
  }: { includeDiscussion?: boolean; quotedBy?: string; preview?: boolean } = {}
): Promise<{ post: ExternalPost | null; comments?: unknown }> {
  const params = new URLSearchParams({ uri });
  if (!includeDiscussion) {
    params.set("kind", "post");
    params.set("detail", "1");
    if (quotedBy) {
      params.set("quotedBy", quotedBy);
    }
  }
  return z
    .object({
      comments: z.unknown().optional(),
      post: mixedExternalPostSchema.nullable(),
    })
    .parse(
      await readProtocolResource(
        `/api/protocols/${externalProvider(uri)}/interactions?${params}`,
        signal,
        { preview }
      )
    );
}

export function useExternalPost(
  uri: string,
  initialPost?: ExternalPost,
  includeDiscussion = true,
  quotedBy?: string,
  previewVisible?: boolean
) {
  const { user } = useSession();
  const viewer = user?.id ?? "guest";
  const client = useQueryClient();
  const federated = externalProvider(uri) === "mastodon";
  return useQuery<ExternalPost | null>({
    // A cache hit skips the skeleton and its observer. Revalidate it immediately.
    enabled: (query) =>
      Boolean(uri) &&
      (previewVisible !== false || query.state.data !== undefined),
    initialData: () => {
      if (externalProvider(uri) === "mastodon") {
        return;
      }
      for (const [, data] of client.getQueriesData({
        predicate: ({ queryKey }) => isExternalViewerQuery(queryKey, viewer),
      })) {
        const post = cachedExternalPost(data, uri);
        if (post) {
          return post;
        }
      }
      return initialPost?.id === uri ? initialPost : undefined;
    },
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }) => {
      const data = await readExternalPost(uri, signal, {
        includeDiscussion,
        quotedBy,
        preview: previewVisible !== undefined,
      });
      if (includeDiscussion) {
        const comments = externalCommentPageSchema.parse(data.comments);
        // Seed the first discussion page without replacing an already paginated thread.
        client.setQueryData(
          ["external-discussion", uri, viewer],
          refreshDiscussionHead(comments, federated)
        );
      }
      return data.post;
    },
    queryKey: [
      "external-post",
      uri,
      viewer,
      ...(includeDiscussion ? [] : ["parent"]),
      ...(quotedBy ? [quotedBy] : []),
    ],
    retry: false,
    staleTime: federated ? 0 : 30_000,
    ...(federated
      ? {
          gcTime: 0,
          refetchInterval: 45_000,
          refetchIntervalInBackground: false,
        }
      : {}),
  });
}
