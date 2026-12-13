import { describe, expect, test } from "bun:test";

describe("proxy middleware matcher config", () => {
  // Mirrors the matcher in proxy.ts. /api/ is deliberately NOT excluded so
  // route handlers get the guard and security headers too.
  const matcherPattern =
    /^\/(?:(?!_next\/|favicon|fonts\/|avatars\/|socials\/|site\.webmanifest|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|eot|webmanifest|json)$).*)$/;

  test("matches application page paths", () => {
    expect(matcherPattern.test("/")).toBe(true);
    expect(matcherPattern.test("/feed")).toBe(true);
    expect(matcherPattern.test("/messages")).toBe(true);
    expect(matcherPattern.test("/posts/12345")).toBe(true);
    expect(matcherPattern.test("/users/alice")).toBe(true);
  });

  test("matches api routes so they are guarded and header-stamped", () => {
    expect(matcherPattern.test("/api/health")).toBe(true);
    expect(matcherPattern.test("/api/posts/for-you")).toBe(true);
    expect(matcherPattern.test("/api/media/some-id")).toBe(true);
  });

  test("excludes static assets and internal paths", () => {
    expect(matcherPattern.test("/avatars/default-1.png")).toBe(false);
    expect(matcherPattern.test("/avatars/default-2.png")).toBe(false);
    expect(matcherPattern.test("/favicon.ico")).toBe(false);
    expect(matcherPattern.test("/fonts/inter.woff2")).toBe(false);
    expect(matcherPattern.test("/socials/x.svg")).toBe(false);
    expect(matcherPattern.test("/site.webmanifest")).toBe(false);
    expect(matcherPattern.test("/manifest.json")).toBe(false);
    expect(matcherPattern.test("/_next/static/chunks/main.js")).toBe(false);
  });

  test("serves the container liveness probe from a static asset outside the proxy", async () => {
    const livenessPath = "/favicon/favicon-16x16.png";
    expect(matcherPattern.test(livenessPath)).toBe(false);
    expect(
      await Bun.file(
        new URL(`../public${livenessPath}`, import.meta.url)
      ).exists()
    ).toBe(true);
  });
});
