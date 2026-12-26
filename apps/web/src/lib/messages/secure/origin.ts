const localHosts = new Set(["localhost", "127.0.0.1", "10.0.2.2"]);

// Next development servers can normalize the URL hostname to localhost.
// Match the actual Host header without trusting forwarded origins.
export function matchesDeliveryOrigin(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!host || host === url.host) {
    return origin === url.origin;
  }
  if (!localHosts.has(url.hostname)) {
    return false;
  }
  for (const name of localHosts) {
    const expected = url.port ? `${name}:${url.port}` : name;
    if (host === expected) {
      return origin === `${url.protocol}//${expected}`;
    }
  }
  return false;
}
