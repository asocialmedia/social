import { z } from "zod";

import { networkRequest } from "../lib/network-api";
import { useProtocolResource } from "./use-protocol-resource";

export const mastodonConnectionPath = "/api/protocols/mastodon/oauth";
const connectionSchema = z.object({
  connected: z.boolean(),
  handle: z.string(),
});

// All visible hearts and account settings share one read per viewer.
export function useMastodonConnection(userId: string | undefined) {
  return useProtocolResource(
    `mastodon-connection:${userId ?? "guest"}`,
    async (signal) =>
      connectionSchema.parse(
        await networkRequest(mastodonConnectionPath, { signal })
      ),
    Boolean(userId)
  );
}
