import {
  mastodonInstance,
  mastodonResourceQuery,
} from "@asm/protocols/discovery";
import type { MastodonResourceQuery } from "@asm/protocols/discovery";

type Search = Extract<MastodonResourceQuery, { kind: "search" }>;

// Only explicit Mastodon searches forward free text. All-networks lookups
// contact an origin for an explicit full address or hashtag.
export function mastodonSearchPlan(
  query: string,
  kind: "all" | "user" | "tag" | "post",
  selected: boolean
): Search | undefined {
  const value = query.trim();
  const term = value.replace(/^@/u, "");
  const host = mastodonInstance.safeParse(term.toLowerCase()).data;
  if (host && selected) {
    return { kind: "search", scope: "instance", instance: host, term: host };
  }
  const [name = "", domain, extra] = term.split("@");
  if (
    extra !== undefined ||
    (domain !== undefined &&
      !selected &&
      !value.startsWith("@") &&
      !value.startsWith("#"))
  ) {
    return;
  }
  const instance = mastodonInstance.safeParse(
    domain?.toLowerCase() ?? "mastodon.social"
  ).data;
  if (!instance) {
    return;
  }
  if (
    kind === "tag" ||
    name.startsWith("#") ||
    (selected && kind === "post" && !domain)
  ) {
    const tag = name.replace(/^#/u, "");
    if (/^[\p{L}\p{N}_]{1,64}$/u.test(tag)) {
      return { kind: "search", scope: "tag", instance, term: tag };
    }
    return;
  }
  if (domain) {
    if (/^[A-Za-z0-9_]{1,64}$/u.test(name)) {
      return { kind: "search", scope: "account", instance, term: name };
    }
    return;
  }
  if (!selected || name.length < 2) {
    return;
  }
  const plan = mastodonResourceQuery.safeParse({
    kind: "search",
    scope: "profile",
    instance,
    term: name,
  }).data;
  return plan?.kind === "search" ? plan : undefined;
}
