const localClassifierHosts = new Set([
  "localhost",
  "127.0.0.1",
  "asmdev-classifier",
]);

export type ClassifierRoute =
  | "/v1/model"
  | "/v1/classify"
  | "/v1/promotion/batch";

// Preserve any reverse-proxy path prefix (such as /classifier) while enforcing
// HTTPS outside the local development hosts and rejecting embedded credentials.
export function resolveClassifierEndpoint(
  baseUrl: string,
  route: ClassifierRoute
): URL {
  const parsed = new URL(baseUrl);
  const localHttp =
    parsed.protocol === "http:" && localClassifierHosts.has(parsed.hostname);
  if (
    (parsed.protocol !== "https:" && !localHttp) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("Invalid classifier endpoint");
  }
  const basePath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = `${basePath}${route}`;
  return parsed;
}
