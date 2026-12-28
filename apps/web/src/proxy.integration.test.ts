import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { consumeRateLimit, redis } from "@asm/db";
import { NextRequest } from "next/server";

import { issueInstallToken } from "./lib/mobile/install-token";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run proxy integration tests with bun run test --integration."
  );
}

const runId = crypto.randomUUID().slice(0, 8);
function ip(tag: string): string {
  return `2001:db8:${runId.slice(0, 4)}:${runId.slice(4)}::${tag === "saturated" ? "1" : "2"}`;
}

const used = new Set([ip("proxy"), ip("saturated")]);

const { proxy } = await import("./proxy");

function makeRequest(
  url: string,
  headers: Record<string, string>,
  method = "GET"
): NextRequest {
  return new NextRequest(url, {
    headers: { "x-real-ip": ip("proxy"), ...headers },
    method,
  });
}

async function fill(
  bucket: string,
  identifier: string,
  limit: number
): Promise<void> {
  for (let i = 0; i < limit; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential fills keep the fixed-window count exact
    await consumeRateLimit({ bucket, identifier, limit, windowSeconds: 60 });
  }
}

afterEach(async () => {
  for (const identifier of used) {
    // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
    const keys = await redis.keys(`ratelimit:*:${identifier}:*`);
    if (keys.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- cleanup is sequential by design
      await redis.del(...keys);
    }
  }
});

afterAll(() => redis.disconnect());

test("the retired archive stays missing without blocking post permalinks or the reserved profile", async () => {
  const headers = { host: "localhost:3000" };
  const check = (path: string, method = "GET") =>
    proxy(makeRequest(`http://localhost:3000${path}`, headers, method));
  expect(await check("/posts")).toHaveProperty("status", 404);
  expect(await check("/posts?preview=1", "HEAD")).toHaveProperty("status", 404);
  expect(await check("/posts/abc")).toHaveProperty("status", 200);
  expect(await check("/users/posts")).toHaveProperty("status", 200);
});

test("legacy redirects do not count against API budgets", async () => {
  const headers = { host: "localhost:3000" };
  const response = await proxy(
    makeRequest(
      "http://localhost:3000/users/alice/followers?tab=following",
      headers
    )
  );
  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe(
    "http://localhost:3000/alice/followers?tab=following"
  );
});

test("a saturated IP receives a shaped 429 from the real counter", async () => {
  const client = ip("saturated");
  await fill("api", client, 240);
  const response = await proxy(
    makeRequest("http://localhost:3000/api/tags", {
      "cf-connecting-ip": client,
      host: "localhost:3000",
      "sec-fetch-site": "same-origin",
    })
  );
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).not.toBeNull();
});

test("health probes never touch the limiter", async () => {
  const response = await proxy(
    makeRequest("http://localhost:3000/api/health", { host: "localhost:3000" })
  );
  expect(response.status).not.toBe(429);
});

describe("proxy middleware", () => {
  test("legacy profile redirects preserve follower tabs and app routes", async () => {
    const headers = { host: "localhost:3000" };
    const response = await proxy(
      makeRequest(
        "http://localhost:3000/users/alice/followers?tab=following",
        headers
      )
    );
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/alice/followers?tab=following"
    );
    const collision = await proxy(
      makeRequest("http://localhost:3000/users/settings", headers)
    );
    expect(collision.status).toBe(200);
    expect(collision.headers.get("location")).toBeNull();
    const direct = await proxy(
      makeRequest("http://localhost:3000/alice", headers)
    );
    expect(direct.status).toBe(200);
  });
  test("Bluesky OAuth redirects reach state validation while adjacent mutation routes reject cross-site requests", async () => {
    const headers = {
      host: "asocialmedia.cc",
      referer: "https://bsky.social/",
      "sec-fetch-mode": "navigate",
      "sec-fetch-site": "cross-site",
    };
    const callback = await proxy(
      makeRequest(
        "https://asocialmedia.cc/api/protocols/bluesky/oauth/callback?code=example&state=example",
        headers
      )
    );
    expect(callback.status).toBe(200);
    const rejected = await Promise.all(
      [
        "/api/protocols/bluesky/link",
        "/api/protocols/bluesky/oauth/callback/forged",
      ].map((path) =>
        proxy(makeRequest(`https://asocialmedia.cc${path}`, headers, "POST"))
      )
    );
    for (const response of rejected) {
      expect(response.status).toBe(403);
    }
  });
  test("Mastodon callback and native ticket navigation reach state validation while cross-site writes and account reads stay blocked", async () => {
    const origin = "https://asocialmedia.cc/api/protocols/mastodon";
    const headers = {
      host: "asocialmedia.cc",
      referer: "https://social.example/",
      "sec-fetch-site": "cross-site",
      "sec-fetch-mode": "navigate",
    };
    const native = {
      ...headers,
      referer: "android-app://cc.asocialmedia.mobile/",
    };
    const launch = `${origin}/oauth?ticket=${"a".repeat(43)}`;
    const reads = await Promise.all([
      proxy(makeRequest(`${origin}/oauth/callback?state=test`, headers)),
      proxy(makeRequest(launch, native)),
      proxy(makeRequest(launch, headers)),
      proxy(makeRequest(`${origin}/oauth`, native)),
      proxy(makeRequest(`${origin}/oauth/callback/extra`, headers)),
    ]);
    expect(reads.map((response) => response.status)).toEqual([
      200, 200, 403, 403, 403,
    ]);
    const writes = await Promise.all(
      ["oauth", "oauth/callback", "write"].map((path) =>
        proxy(makeRequest(`${origin}/${path}`, headers, "POST"))
      )
    );
    expect(writes.map((response) => response.status)).toEqual([403, 403, 403]);
  });
  test("permits same-origin camera capture after client navigation from Home", async () => {
    const responses = await Promise.all(
      ["/", "/camera"].map((pathname) =>
        proxy(
          makeRequest(`http://localhost:3000${pathname}`, {
            host: "localhost:3000",
          })
        )
      )
    );
    for (const response of responses) {
      expect(response.headers.get("permissions-policy")).toBe(
        "camera=(self), microphone=(self), geolocation=()"
      );
    }
  });
  test("does not redirect loopback requests even with x-forwarded-proto http", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://localhost:3000/avatars/default-1.png", {
        host: "localhost:3000",
        "x-forwarded-proto": "http",
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("does not redirect 127.0.0.1 image optimizer fetches with x-forwarded-proto http", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://127.0.0.1:3000/avatars/default-2.png", {
        host: "127.0.0.1:3000",
        "x-forwarded-proto": "http",
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("does not redirect untrusted host headers (prevents open redirect)", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://evil-attacker.com/feed", {
        host: "evil-attacker.com",
        "x-forwarded-proto": "http",
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("redirects plain HTTP forwarded requests on approved production domain", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://asocialmedia.cc/feed", {
        host: "asocialmedia.cc",
        "x-forwarded-proto": "http",
      });
      const res = await proxy(req);
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe("https://asocialmedia.cc/feed");
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("does not redirect HTTPS forwarded requests on production domain", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://asocialmedia.cc/feed", {
        host: "asocialmedia.cc",
        "x-forwarded-proto": "https",
      });
      const res = await proxy(req);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("applies hardening security headers to every response", async () => {
    const req = makeRequest("http://localhost:3000/feed", {
      host: "localhost:3000",
    });
    const res = await proxy(req);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(res.headers.get("content-security-policy")).toContain(
      "frame-ancestors"
    );
    // HSTS only ships in production.
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });

  test("adds HSTS in production", async () => {
    const originalEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      const req = makeRequest("http://localhost:3000/feed", {
        host: "localhost:3000",
      });
      const res = await proxy(req);
      expect(res.headers.get("strict-transport-security")).toContain(
        "max-age="
      );
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  test("rejects direct-to-origin traffic when Cloudflare enforcement is on", async () => {
    const originalEnv = process.env.NODE_ENV;
    const originalFlag = process.env.ENFORCE_CLOUDFLARE;
    try {
      process.env.NODE_ENV = "production";
      process.env.ENFORCE_CLOUDFLARE = "1";
      // Re-import with the flag set: the flag is read at module load.
      const { proxy: flaggedProxy } = await import("./proxy?cf-enforced");
      const noCf = makeRequest("http://localhost:3000/feed", {
        host: "asocialmedia.cc",
      });
      const rejected = await flaggedProxy(noCf);
      expect(rejected.status).toBe(403);

      const withCf = makeRequest("http://localhost:3000/feed", {
        "cf-connecting-ip": "203.0.113.7",
        host: "asocialmedia.cc",
      });
      const allowed = await flaggedProxy(withCf);
      expect(allowed.status).toBe(200);
    } finally {
      process.env.NODE_ENV = originalEnv;
      if (originalFlag === undefined) {
        delete process.env.ENFORCE_CLOUDFLARE;
      } else {
        process.env.ENFORCE_CLOUDFLARE = originalFlag;
      }
    }
  });

  test("allows public media read endpoints without same-origin evidence and sets x-robots-tag noindex", async () => {
    const avatarReq = makeRequest(
      "http://localhost:3000/api/users/avatar/user123/image",
      {
        host: "localhost:3000",
      }
    );
    const avatarRes = await proxy(avatarReq);
    expect(avatarRes.status).toBe(200);
    expect(avatarRes.headers.get("x-robots-tag")).toBe("noindex");

    const mediaReq = makeRequest("http://localhost:3000/api/media/med123", {
      host: "localhost:3000",
    });
    const mediaRes = await proxy(mediaReq);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get("x-robots-tag")).toBe("noindex");
  });
});

describe("api cross-site guard", () => {
  // The guard must reject genuine browser CSRF while letting through callers
  // that send no origin metadata at all - the native app's fetch, CLI tools,
  // server-to-server. Those used to be rejected, which 403'd the mobile client.
  const API = "https://asocialmedia.cc/api/auth/get-session";

  test("allows the OAuth browser bootstrap from Android Custom Tabs", async () => {
    const res = await proxy(
      makeRequest("https://asocialmedia.cc/api/auth/expo-authorization-proxy", {
        host: "asocialmedia.cc",
        referer: "android-app://cc.asocialmedia.mobile/",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "cross-site",
      })
    );
    expect(res.status).toBe(200);
  });

  test("does not exempt mutations or neighboring OAuth proxy paths", async () => {
    const headers = {
      host: "asocialmedia.cc",
      referer: "android-app://cc.asocialmedia.mobile/",
      "sec-fetch-site": "cross-site",
    };
    const endpoint =
      "https://asocialmedia.cc/api/auth/expo-authorization-proxy";
    const mutation = await proxy(makeRequest(endpoint, headers, "POST"));
    const neighbor = await proxy(makeRequest(`${endpoint}/other`, headers));
    expect(mutation.status).toBe(403);
    expect(neighbor.status).toBe(403);
  });

  test("keeps cross-site web callers blocked at the OAuth bootstrap", async () => {
    const res = await proxy(
      makeRequest("https://asocialmedia.cc/api/auth/expo-authorization-proxy", {
        host: "asocialmedia.cc",
        referer: "https://evil.example/",
        "sec-fetch-mode": "navigate",
        "sec-fetch-site": "cross-site",
      })
    );
    expect(res.status).toBe(403);
  });

  test("allows a native client that sends no origin metadata", async () => {
    const res = await proxy(
      makeRequest(API, { host: "asocialmedia.cc", "user-agent": "okhttp/4.9" })
    );
    expect(res.status).toBe(200);
  });

  test("allows a same-origin browser request", async () => {
    const res = await proxy(
      makeRequest(API, {
        host: "asocialmedia.cc",
        origin: "https://asocialmedia.cc",
      })
    );
    expect(res.status).toBe(200);
  });

  test("rejects a cross-site Origin", async () => {
    const res = await proxy(
      makeRequest(API, {
        host: "asocialmedia.cc",
        origin: "https://evil.example",
      })
    );
    expect(res.status).toBe(403);
  });

  test("rejects a cross-site Referer", async () => {
    const res = await proxy(
      makeRequest(API, {
        host: "asocialmedia.cc",
        referer: "https://evil.example/page",
      })
    );
    expect(res.status).toBe(403);
  });

  test("rejects Sec-Fetch-Site: cross-site", async () => {
    const res = await proxy(
      makeRequest(API, {
        host: "asocialmedia.cc",
        "sec-fetch-site": "cross-site",
      })
    );
    expect(res.status).toBe(403);
  });
});

describe("install-token gate", () => {
  const SECRET = "unit-test-install-secret";
  const CHANGE_API = "https://asocialmedia.cc/api/some/mutation";

  // The only session token the stand-in auth service below resolves. Everything
  // else is exactly as a script would send it: right shape, no session behind
  // it.
  const REAL_SESSION = "real-session-token";
  const realFetch = globalThis.fetch;

  // The proxy's gate asks the auth service whether a presented credential
  // resolves to a live session. Stubbing the network rather than the module
  // keeps the real resolution in play, so these tests exercise the actual
  // boundary instead of a stub of it - and module mocks leak across test files
  // in this runner.
  function stubAuthService(): void {
    globalThis.fetch = ((
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      if (!String(input).includes("/api/auth/get-session")) {
        return realFetch(input, init);
      }
      const headers = new Headers(init?.headers);
      return Promise.resolve(
        authServiceResponse(
          headers.get("authorization") ?? "",
          headers.get("cookie") ?? ""
        )
      );
    }) as typeof fetch;
  }

  function authServiceResponse(
    authorization: string,
    cookie: string
  ): Response {
    const bearer = authorization.replace(/^Bearer\s+/i, "");
    const cookieToken =
      /(?:^|;\s*)(?:__Secure-)?(?:better-auth\.)?session_token=(?<token>[^;]+)/.exec(
        cookie
      )?.groups?.token;
    if (bearer !== REAL_SESSION && cookieToken !== REAL_SESSION) {
      return Response.json(null, { status: 200 });
    }
    return Response.json({ session: { id: "s1" }, user: { id: "u1" } });
  }

  beforeEach(() => {
    stubAuthService();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function withSecret<T>(run: () => Promise<T>): Promise<T> {
    const original = process.env.MOBILE_INSTALL_SECRET;
    process.env.MOBILE_INSTALL_SECRET = SECRET;
    try {
      return await run();
    } finally {
      if (original === undefined) {
        delete process.env.MOBILE_INSTALL_SECRET;
      } else {
        process.env.MOBILE_INSTALL_SECRET = original;
      }
    }
  }

  test("service reconciliation reaches its own bearer authentication without exempting adjacent mutations", async () => {
    await withSecret(async () => {
      const response = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/internal/protocols/follows",
          { authorization: "Bearer service-token", host: "asocialmedia.cc" },
          "POST"
        )
      );
      expect(response.status).toBe(200);
      const adjacent = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/internal/protocols/follows/other",
          { host: "asocialmedia.cc" },
          "POST"
        )
      );
      expect(adjacent.status).toBe(403);
      const crossSite = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/internal/protocols/follows",
          { host: "asocialmedia.cc", origin: "https://evil.example" },
          "POST"
        )
      );
      expect(crossSite.status).toBe(403);
    });
  });

  test("blocks a scripted mutation that presents no token", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          { host: "asocialmedia.cc", "user-agent": "curl/8" },
          "POST"
        )
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "install-token-required" });
    });
  });

  test("blocks a mutation carrying a forged token", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          {
            host: "asocialmedia.cc",
            "x-asm-install": "v1.forged.1700000000000.nope",
          },
          "POST"
        )
      );
      expect(res.status).toBe(403);
    });
  });

  test("allows a mutation carrying a valid install token", async () => {
    await withSecret(async () => {
      const issued = issueInstallToken(SECRET);
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          { host: "asocialmedia.cc", "x-asm-install": issued?.token ?? "" },
          "POST"
        )
      );
      expect(res.status).toBe(200);
    });
  });

  test("leaves read-only requests open for public content", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest("https://asocialmedia.cc/api/communities", {
          host: "asocialmedia.cc",
        })
      );
      expect(res.status).toBe(200);
    });
  });

  test("leaves signing in token-free (rate limits guard it instead)", async () => {
    await withSecret(async () => {
      const paths = [
        "/api/auth/sign-in/email",
        "/api/auth/sign-in/username",
        "/api/auth/sign-in/social",
        "/api/auth/two-factor/verify-totp",
        "/api/auth/passkey/verify-authentication",
        "/api/auth/sign-out",
        "/api/reset-password",
        "/api/auth/reset-password",
      ];
      const responses = await Promise.all(
        paths.map((path) =>
          proxy(
            makeRequest(
              `https://asocialmedia.cc${path}`,
              { host: "asocialmedia.cc", "user-agent": "okhttp/4.12" },
              "POST"
            )
          )
        )
      );
      for (const res of responses) {
        expect(res.status).toBe(200);
      }
      // Sign-up stays behind its own gates, and unrelated mutations still
      // need the token.
      const blocked = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/auth/update-user",
          { host: "asocialmedia.cc", "user-agent": "okhttp/4.12" },
          "POST"
        )
      );
      expect(blocked.status).toBe(403);
    });
  });

  test("leaves the register bootstrap open (Turnstile-gated instead)", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest("https://asocialmedia.cc/api/mobile/register", {
          host: "asocialmedia.cc",
        })
      );
      expect(res.status).toBe(200);
    });
  });

  test("leaves the signup bootstrap open (Turnstile + OTP gated instead)", async () => {
    await withSecret(async () => {
      const responses = await Promise.all(
        ["/api/signup", "/api/signup/resend", "/api/verify-email"].map((path) =>
          proxy(
            makeRequest(
              `https://asocialmedia.cc${path}`,
              {
                host: "asocialmedia.cc",
              },
              "POST"
            )
          )
        )
      );
      for (const res of responses) {
        expect(res.status).toBe(200);
      }
    });
  });

  test("still gates auth mutations outside the sign-in family", async () => {
    await withSecret(async () => {
      const responses = await Promise.all(
        ["/api/auth/update-user", "/api/auth/change-password"].map((path) =>
          proxy(
            makeRequest(
              `https://asocialmedia.cc${path}`,
              { host: "asocialmedia.cc" },
              "POST"
            )
          )
        )
      );
      for (const res of responses) {
        expect(res.status).toBe(403);
      }
    });
  });

  test("does not gate browser mutations with same-origin evidence", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          { host: "asocialmedia.cc", origin: "https://asocialmedia.cc" },
          "POST"
        )
      );
      expect(res.status).toBe(200);
    });
  });

  test("leaves view counting token-free (deduped telemetry, not state)", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/views/batch",
          { host: "asocialmedia.cc", "user-agent": "okhttp/4.12" },
          "POST"
        )
      );
      expect(res.status).toBe(200);
    });
  });

  test("blocks a forged bearer value, which is only the SHAPE of a credential", async () => {
    await withSecret(async () => {
      // The regression this pins: the gate used to read the shape of the
      // credential rather than proving it, so `Bearer x` was a universal key
      // into every non-exempt mutation - including the guest branch of
      // /api/search POST, which writes to the shared suggestion cache.
      const res = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/search",
          {
            authorization: "Bearer x",
            host: "asocialmedia.cc",
          },
          "POST"
        )
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "install-token-required" });
    });
  });

  test("blocks a fabricated session cookie", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          "https://asocialmedia.cc/api/search",
          {
            cookie: "better-auth.session_token=not-a-real-session",
            host: "asocialmedia.cc",
          },
          "POST"
        )
      );
      expect(res.status).toBe(403);
    });
  });

  test("allows a mutation that presents a real session", async () => {
    await withSecret(async () => {
      // The auth service is the only thing that can answer this, so the test
      // stands one in: a resolved session is the whole point of the exemption.
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          {
            authorization: "Bearer real-session-token",
            host: "asocialmedia.cc",
          },
          "POST"
        )
      );
      expect(res.status).toBe(200);
    });
  });

  test("allows a mutation that presents both a real session and no token", async () => {
    await withSecret(async () => {
      const res = await proxy(
        makeRequest(
          CHANGE_API,
          {
            cookie: "better-auth.session_token=real-session-token",
            host: "asocialmedia.cc",
          },
          "POST"
        )
      );
      expect(res.status).toBe(200);
    });
  });
});
