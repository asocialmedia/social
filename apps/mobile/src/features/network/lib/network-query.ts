export interface NetworkRequestContext {
  scope: string;
  prefetch?: boolean;
  profile: string;
  locale: string;
  source?: "all" | "asm";
  surface?: "home" | "explore";
}
export function appendNetworkQuery(
  path: string,
  context?: NetworkRequestContext
): string {
  if (!context) {
    return path;
  }
  const [base, raw = ""] = path.split("?", 2);
  const query = new URLSearchParams(raw);
  query.set("network", context.scope);
  query.set("profile", context.profile);
  query.set("locale", context.locale);
  if (context.prefetch && !query.has("cursor") && !query.has("initialId")) {
    query.set("prefetch", "1");
  }
  if (context.source) {
    query.set("source", context.source);
  }
  if (context.surface) {
    query.set("surface", context.surface);
  }
  return `${base}?${query}`;
}
