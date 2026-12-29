import { lookup } from "node:dns/promises";

import { isPrivateOrReservedHost } from "@asm/protocols/contracts";
import {
  abortable,
  mastodonBatchIds,
  mastodonDiscoveryInstances,
  mastodonInstance,
  mastodonLocalId,
} from "@asm/protocols/discovery";
import type { MastodonInstance } from "@asm/protocols/discovery";
import { z } from "zod";

import { scheduledSubject, mastodonSubjectPages } from "./mastodon-subjects";

const tagName = z.string().regex(/^[\p{L}\p{N}_]{1,64}$/u);
const accountName = z.string().regex(/^[A-Za-z0-9_]{1,64}$/);
const operation = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("trends"),
    offset: z.union([z.literal(0), z.literal(40), z.literal(80)]),
  }),
  z.strictObject({ kind: z.literal("tags") }),
  z.strictObject({ kind: z.literal("webfinger"), name: accountName }),
  z.strictObject({
    kind: z.literal("profiles"),
    term: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[\p{L}\p{N}\p{M}_ .-]+$/u),
  }),
  z.strictObject({
    kind: z.literal("clips"),
    tag: tagName,
  }),
  z.strictObject({
    kind: z.literal("tag"),
    tag: tagName,
    since: mastodonLocalId.optional(),
  }),
  z.strictObject({
    kind: z.literal("public"),
    since: mastodonLocalId.optional(),
  }),
  z.strictObject({ kind: z.literal("batch"), ids: mastodonBatchIds }),
  z.strictObject({ kind: z.literal("status"), id: mastodonLocalId }),
  z.strictObject({ kind: z.literal("context"), id: mastodonLocalId }),
  z.strictObject({ kind: z.literal("accountById"), id: mastodonLocalId }),
  z.strictObject({ kind: z.literal("account"), name: accountName }),
  z.strictObject({
    kind: z.literal("posts"),
    id: mastodonLocalId,
    before: mastodonLocalId.optional(),
    onlyMedia: z.literal(true).optional(),
    boosts: z.literal(true).optional(),
  }),
]);

export type MastodonRead = z.infer<typeof operation>;

export function mastodonUrl(instance: MastodonInstance, input: MastodonRead) {
  const base = `https://${mastodonInstance.parse(instance)}/api/v1`;
  const read = operation.parse(input);
  switch (read.kind) {
    case "webfinger": {
      const params = new URLSearchParams({
        resource: `acct:${read.name}@${instance}`,
      });
      return `https://${instance}/.well-known/webfinger?${params}`;
    }
    case "profiles": {
      const params = new URLSearchParams({
        q: read.term,
        type: "accounts",
        limit: "6",
        resolve: "false",
      });
      return `https://${instance}/api/v2/search?${params}`;
    }
    case "trends": {
      return `${base}/trends/statuses?limit=40${read.offset ? `&offset=${read.offset}` : ""}`;
    }
    case "clips": {
      return `${base}/timelines/tag/${encodeURIComponent(read.tag)}?local=true&only_media=true&limit=40`;
    }
    case "tags": {
      return `${base}/trends/tags?limit=10`;
    }
    case "tag":
    case "public": {
      const path =
        read.kind === "tag" ? `tag/${encodeURIComponent(read.tag)}` : "public";
      return `${base}/timelines/${path}?local=true&limit=20${read.since ? `&${read.kind === "public" ? "min_id" : "since_id"}=${read.since}` : ""}`;
    }
    case "batch": {
      return `${base}/statuses?${new URLSearchParams(read.ids.map((id) => ["id[]", id]))}`;
    }
    case "status":
    case "context": {
      return `${base}/statuses/${read.id}${read.kind === "context" ? "/context" : ""}`;
    }
    case "accountById": {
      return `${base}/accounts/${read.id}`;
    }
    case "account": {
      return `${base}/accounts/lookup?acct=${read.name}`;
    }
    case "posts": {
      return `${base}/accounts/${read.id}/statuses?limit=20&exclude_reblogs=${read.boosts ? "false" : "true"}${read.onlyMedia ? "&only_media=true" : ""}${read.before ? `&max_id=${read.before}` : ""}`;
    }
    default: {
      throw new Error("Invalid Mastodon read");
    }
  }
}

// Rebuild the request from bounded fields. Reject extra parameters, path tricks and credentials.
export function mastodonOperation(
  target: URL
): MastodonRead["kind"] | undefined {
  // Enforce rollback at both the coordinator and the reader before DNS or dispatch.
  if (process.env.ASM_MASTODON_READS === "0") {
    return;
  }
  const host = mastodonInstance.safeParse(target.hostname);
  if (!host.success) {
    return;
  }
  if (mastodonSubjectPages(target)?.full === target.href) {
    return "tag";
  }
  const [, api, version, resource, value, child] = target.pathname.split("/");

  const query = target.searchParams;
  const since =
    query.get(value === "public" ? "min_id" : "since_id") ?? undefined;
  let candidate: unknown;
  if (target.pathname === "/.well-known/webfinger") {
    candidate = {
      kind: "webfinger",
      name: query.get("resource")?.slice(5).split("@")[0],
    };
  } else if (target.pathname === "/api/v2/search") {
    candidate = { kind: "profiles", term: query.get("q") };
  } else if (api !== "api" || version !== "v1") {
    return;
  } else if (resource === "trends") {
    candidate =
      value === "tags"
        ? { kind: "tags" }
        : { kind: "trends", offset: Number(query.get("offset")) };
  } else if (
    resource === "timelines" &&
    value === "tag" &&
    query.has("only_media")
  ) {
    if (!child || !scheduledSubject(target.hostname, child)) {
      return;
    }
    candidate = { kind: "clips", tag: decodeURIComponent(child) };
  } else if (resource === "timelines") {
    candidate =
      value === "public"
        ? { kind: "public", since }
        : { kind: "tag", tag: decodeURIComponent(child ?? ""), since };
  } else if (resource === "statuses" && !value) {
    candidate = { kind: "batch", ids: query.getAll("id[]") };
  } else if (resource === "statuses") {
    candidate = { kind: child === "context" ? "context" : "status", id: value };
  } else if (resource === "accounts" && value !== "lookup" && !child) {
    candidate = { kind: "accountById", id: value };
  } else if (resource === "accounts") {
    candidate =
      value === "lookup"
        ? { kind: "account", name: query.get("acct") }
        : {
            kind: "posts",
            id: value,
            before: query.get("max_id") ?? undefined,
            boosts: query.get("exclude_reblogs") === "false" ? true : undefined,
            onlyMedia: query.get("only_media") === "true" ? true : undefined,
          };
  }
  const read = operation.safeParse(candidate);
  return read.success && target.href === mastodonUrl(host.data, read.data)
    ? read.data.kind
    : undefined;
}

export async function fetchMastodon(
  raw: string,
  init: RequestInit,
  resolve: (
    host: string,
    options: { all: true }
  ) => Promise<{ address: string; family: number }[]> = lookup
) {
  const target = new URL(raw);
  if (!mastodonOperation(target)) {
    throw new Error("Unsupported Mastodon operation");
  }
  return await fetchPinned(target, init, resolve);
}

// The coordinator chooses public subjects independently of any viewer.
// The interactive reader cannot supply a federated URL or extra parameters.
export async function fetchFederatedSubject(
  issuer: string,
  term: string,
  signal: AbortSignal
) {
  if (
    process.env.ASM_MASTODON_READS === "0" ||
    !mastodonDiscoveryInstances.some((seed) => seed === issuer) ||
    !tagName.safeParse(term).success
  ) {
    throw new Error("Unsupported Mastodon subject");
  }
  const target = new URL(
    `https://${issuer}/api/v1/timelines/tag/${encodeURIComponent(term)}?limit=40`
  );
  return await fetchPinned(target, { signal }, lookup);
}

async function fetchPinned(
  target: URL,
  init: RequestInit,
  resolve: (
    host: string,
    options: { all: true }
  ) => Promise<{ address: string; family: number }[]>
) {
  const host = target.hostname;
  const addresses = await abortable(
    resolve(host, { all: true }),
    init.signal ?? AbortSignal.timeout(4000)
  );
  const selected =
    addresses.find((entry) => entry.family === 4) ??
    addresses.find((entry) => entry.family === 6);
  if (
    !selected ||
    addresses.some(({ address }) => isPrivateOrReservedHost(address))
  ) {
    throw new Error("Mastodon destination unavailable");
  }
  init.signal?.throwIfAborted();
  target.hostname =
    selected.family === 6 ? `[${selected.address}]` : selected.address;
  return fetch(target, {
    headers: {
      host,
      accept:
        target.pathname === "/.well-known/webfinger"
          ? "application/jrd+json, application/json"
          : "application/json",
      "user-agent": "Asocialmedia/1.0 (+https://asocialmedia.cc)",
    },
    tls: { serverName: host },
    proxy: false,
    redirect: "error",
    signal: init.signal,
  });
}
