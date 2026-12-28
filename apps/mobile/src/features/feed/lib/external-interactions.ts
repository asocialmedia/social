import {
  externalProvider,
  mixedExternalPostSchema,
  externalCommentPageSchema,
  externalStateSchema,
} from "@asm/protocols/discovery";
import type { ExternalMutation } from "@asm/protocols/discovery";
import { z } from "zod";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { withAuthHeaders } from "@/lib/network/auth-headers";

const detailSchema = z.object({
  comments: externalCommentPageSchema,
  post: mixedExternalPostSchema.nullable(),
});
export const externalLibrarySchema = z.object({
  cursor: z
    .object({ externalPostId: z.string(), updatedAt: z.string() })
    .nullable(),
  items: z.array(
    z.object({ post: mixedExternalPostSchema.nullable(), uri: z.string() })
  ),
});
export async function externalRequest(
  query: URLSearchParams,
  init?: RequestInit
) {
  const cookie = await authClient.getCookie();
  const response = await fetch(
    `${getApiBaseUrl()}/api/protocols/${externalProvider(query.get("uri") ?? "")}/interactions?${query}`,
    {
      ...init,
      headers: withAuthHeaders(
        {
          "x-asm-client": "mobile",
          ...(init?.method === "POST"
            ? { "content-type": "application/json" }
            : {}),
        },
        cookie
      ),
      signal: init?.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
    }
  );
  if (!response.ok) {
    let message = "Couldn't save. Please try again.";
    if (response.status === 429) {
      message = "Please wait a moment before trying again.";
    }
    if (response.status === 410) {
      message = "The source post is unavailable.";
    }
    throw new Error(message);
  }
  return (await response.json()) as unknown;
}
export async function mutateExternal(input: ExternalMutation) {
  return externalStateSchema
    .extend({ upstream: z.enum(["synced", "failed", "not_linked"]).optional() })
    .parse(
      await externalRequest(new URLSearchParams({ uri: input.uri }), {
        body: JSON.stringify(input),
        method: "POST",
      })
    );
}
export async function readExternal(
  uri: string,
  cursor?: { createdAt: string; id: string },
  signal?: AbortSignal
) {
  const query = new URLSearchParams({ uri });
  if (cursor) {
    query.set("cursor", JSON.stringify(cursor));
  }
  return detailSchema.parse(await externalRequest(query, { signal }));
}

const discussionSchema = z.object({
  comments: externalCommentPageSchema,
  partial: z.boolean().optional(),
});
export async function readExternalDiscussion(
  uri: string,
  cursor?: { createdAt: string; id: string },
  signal?: AbortSignal
) {
  const query = new URLSearchParams({ kind: "comments", uri });
  if (cursor) {
    query.set("cursor", JSON.stringify(cursor));
  }
  return discussionSchema.parse(await externalRequest(query, { signal }));
}
export async function readExternalDetail(uri: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ kind: "post", detail: "1", uri });
  return z
    .object({ post: mixedExternalPostSchema.nullable() })
    .parse(await externalRequest(query, { signal }));
}

export async function readExternalParent(
  uri: string,
  signal: AbortSignal,
  quotedBy?: string
) {
  const response = await externalRequest(
    new URLSearchParams({
      kind: "post",
      uri,
      ...(quotedBy ? { quotedBy } : {}),
    }),
    { signal }
  );
  return z.object({ post: mixedExternalPostSchema.nullable() }).parse(response)
    .post;
}
