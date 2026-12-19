import {
  hiddenExternalTargets,
  externalPostStates,
  externalBlockIds,
} from "@asm/db";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { readBlueskyProfileResource } from "@/lib/protocols/service";

const profileQuery = z.object({
  actor: z
    .string()
    .min(3)
    .max(256)
    .regex(
      /^(?:did:(?:plc|web):[A-Za-z0-9._:%-]+|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+)$/
    ),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  tab: z.enum(["posts", "replies", "media"]).optional(),
});

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async (id) => {
    const parsed = profileQuery.safeParse(
      Object.fromEntries(new URL(request.url).searchParams)
    );
    if (!parsed.success) {
      throw new ProtocolGatewayError(400, "invalid_query");
    }
    const session = await getSessionFromApi();
    if (session?.user.id) {
      await consumeProtocolBudget(session.user.id, "read", true);
    }
    const params = new URLSearchParams({ actor: parsed.data.actor });
    if (parsed.data.tab) {
      params.set("tab", parsed.data.tab);
    }
    if (parsed.data.cursor) {
      params.set("cursor", parsed.data.cursor);
    }
    if (parsed.data.limit) {
      params.set("limit", String(parsed.data.limit));
    }
    const resource = await readBlueskyProfileResource(
      parsed.data.tab ? "author-feed" : "profile",
      params,
      request.signal,
      id
    );
    const blocked = await externalBlockIds(session?.user.id);
    const hidden = await hiddenExternalTargets([
      parsed.data.actor,
      ...("items" in resource
        ? resource.items.map((p) => p.id)
        : [resource.id]),
    ]);
    if (hidden.has(parsed.data.actor) || blocked.has(parsed.data.actor)) {
      throw new ProtocolGatewayError(404, "unavailable");
    }
    if (!("items" in resource)) {
      if (hidden.has(resource.id) || blocked.has(resource.id)) {
        throw new ProtocolGatewayError(404, "unavailable");
      }
      return Response.json(resource);
    }
    const visible = resource.items.filter(
      (post) => !hidden.has(post.id) && !blocked.has(post.author.id)
    );
    const states = await externalPostStates(
      visible.map((post) => post.id),
      session?.user.id
    );
    return Response.json({
      ...resource,
      items: visible.map((post) => ({
        ...post,
        asm: states.get(post.id),
      })),
    });
  });
}
