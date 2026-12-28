import "server-only";
import { redis } from "@asm/db";
import {
  consumeSourceBudget,
  mastodonCircuit,
  mastodonInstance,
  mastodonInventoryFor,
  readJsonBounded,
} from "@asm/protocols/discovery";

import { fetchPublicUrl } from "@/lib/link-embeds/public-http-fetch";

import { ProtocolGatewayError } from "./gateway";

interface RequestOptions {
  token?: string;
  form?: Record<string, string>;
  idempotencyKey?: string;
}

export async function mastodonRequest(
  instance: string,
  path: string,
  signal: AbortSignal,
  options: RequestOptions = {}
) {
  const host = mastodonInstance.parse(instance);
  const url = new URL(path, `https://${host}`);
  if (
    process.env.ASM_MASTODON_READS === "0" ||
    url.origin !== `https://${host}` ||
    url.username ||
    url.password ||
    !/^\/(?:api\/v[12]\/|oauth\/(?:token|revoke)$)/u.test(url.pathname)
  ) {
    throw new ProtocolGatewayError(400, "invalid_mastodon_target");
  }
  const prefix = `${mastodonInventoryFor(host)}:authorized`;
  const wait = await consumeSourceBudget(redis, `${prefix}:budget`, {
    limit: 120,
    burst: 24,
  });
  if (wait) {
    throw new ProtocolGatewayError(429, "origin_busy", wait);
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const headers: Record<string, string> = {
    accept: "application/json",
    "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
  };
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.idempotencyKey) {
    headers["idempotency-key"] = options.idempotencyKey;
  }
  if (options.form) {
    headers["content-type"] = "application/x-www-form-urlencoded";
  }
  const response = await mastodonCircuit(redis, prefix, signal, () =>
    fetchPublicUrl(url, {
      headers,
      signal: deadline,
      redirect: "error",
      method: options.form ? "POST" : "GET",
      body: options.form
        ? new URLSearchParams(options.form).toString()
        : undefined,
    })
  );
  if (!response.ok || path === "/oauth/revoke") {
    await response.body?.cancel();
    if (response.ok) {
      return null;
    }
    throw new ProtocolGatewayError(
      response.status >= 500 ? 503 : response.status,
      "mastodon_request_failed"
    );
  }
  return readJsonBounded(
    new Response(response.body, {
      headers: Object.fromEntries(response.headers),
    }),
    1024 * 1024,
    deadline
  );
}
