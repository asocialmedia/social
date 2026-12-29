import type { MastodonResourceQuery } from "@asm/protocols/discovery";
import {
  mastodonResourceQuery,
  mastodonResourceSchema,
  mastodonThreadSchema,
  readJsonBounded,
} from "@asm/protocols/discovery";

import { ProtocolGatewayError } from "./gateway";

export async function readMastodonResource(
  input: MastodonResourceQuery,
  signal: AbortSignal
) {
  const service = process.env.PROTOCOLS_SERVICE_URL;
  const token = process.env.PROTOCOLS_INTERNAL_TOKEN;
  if (process.env.ASM_MASTODON_READS === "0" || !service || !token) {
    throw new ProtocolGatewayError(503, "not_configured");
  }
  const url = new URL("/v1/mastodon", service);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new ProtocolGatewayError(503, "invalid_configuration");
  }
  for (const [key, value] of Object.entries(
    mastodonResourceQuery.parse(input)
  )) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    cache: "no-store",
    signal: bounded,
    redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ProtocolGatewayError(
      503,
      response.status >= 500
        ? "mastodon_transport_failed"
        : "source_read_failed"
    );
  }
  const schema =
    input.kind === "thread" ? mastodonThreadSchema : mastodonResourceSchema;
  const parsed = schema.safeParse(
    await readJsonBounded(response, 1024 * 1024, bounded)
  );
  if (!parsed.success) {
    throw new ProtocolGatewayError(503, "invalid_mastodon_resource");
  }
  const result = parsed.data;
  if (input.kind === "search") {
    if (
      result.items.some(
        (post) => new URL(post.id).hostname !== input.instance
      ) ||
      (input.scope === "account" && (result.profiles?.length ?? 0) > 1) ||
      ((input.scope === "tag" || input.scope === "instance") &&
        result.profiles?.length)
    ) {
      throw new ProtocolGatewayError(503, "invalid_search");
    }
  } else if (input.kind === "batch") {
    const ids = new Set(input.ids.split(","));
    if (
      result.post ||
      result.items.some(
        (post) =>
          new URL(post.id).hostname !== input.instance ||
          !ids.delete(post.id.split("/").at(-1) ?? "")
      )
    ) {
      throw new ProtocolGatewayError(503, "invalid_batch");
    }
  } else if ("actor" in input) {
    if (
      result.author?.id !== input.actor ||
      result.items.some((post) =>
        post.boostedBy
          ? input.kind !== "feed" ||
            !input.boosts ||
            input.tab !== "posts" ||
            post.boostedBy.id !== input.actor
          : post.author.id !== input.actor
      )
    ) {
      throw new ProtocolGatewayError(404, "unavailable");
    }
  } else if (result.post && result.post.id !== input.uri) {
    throw new ProtocolGatewayError(503, "source_read_failed");
  }
  return result;
}
