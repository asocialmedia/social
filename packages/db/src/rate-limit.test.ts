import { describe, expect, test } from "bun:test";

import { getClientIpFromRequest, hashViewerId } from "./rate-limit";

describe("hashViewerId", () => {
  test("produces stable, non-reversible short ids", () => {
    expect(hashViewerId("1.2.3.4")).toBe(hashViewerId("1.2.3.4"));
    expect(hashViewerId("1.2.3.4")).not.toBe(hashViewerId("1.2.3.5"));
    expect(hashViewerId("1.2.3.4")).toHaveLength(24);
    expect(hashViewerId("1.2.3.4")).not.toContain("1.2.3.4");
  });
});

describe("getClientIpFromRequest", () => {
  test("production ignores rotatable forwarding identities and malformed ingress values", () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const cases: HeadersInit[] = [
        { "x-forwarded-for": "203.0.113.9" },
        { "x-real-ip": "203.0.113.10" },
        { "cf-connecting-ip": "attacker", "x-forwarded-for": "203.0.113.11" },
        { "cf-connecting-ip": "203.0.113.1, 203.0.113.2" },
      ];
      for (const headers of cases) {
        expect(
          getClientIpFromRequest(new Request("https://x.test/", { headers }))
        ).toBe("unknown");
      }
      expect(
        getClientIpFromRequest(
          new Request("https://x.test/", {
            headers: { "cf-connecting-ip": "2001:db8::1" },
          })
        )
      ).toBe("2001:db8::1");
    } finally {
      if (previous === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previous;
      }
    }
  });
  test("prefers cf-connecting-ip", () => {
    const request = new Request("https://x.test/", {
      headers: {
        "cf-connecting-ip": "203.0.113.7",
        "x-forwarded-for": "10.0.0.1, 10.0.0.2",
      },
    });
    expect(getClientIpFromRequest(request)).toBe("203.0.113.7");
  });

  test("falls back to the first x-forwarded-for entry", () => {
    const request = new Request("https://x.test/", {
      headers: { "x-forwarded-for": "10.0.0.1, 10.0.0.2" },
    });
    expect(getClientIpFromRequest(request)).toBe("10.0.0.1");
  });

  test("falls back to x-real-ip then unknown", () => {
    const real = new Request("https://x.test/", {
      headers: { "x-real-ip": "192.0.2.9" },
    });
    expect(getClientIpFromRequest(real)).toBe("192.0.2.9");
    expect(getClientIpFromRequest(new Request("https://x.test/"))).toBe(
      "unknown"
    );
  });
});
