import { describe, expect, test } from "bun:test";

import { resolveApiTier } from "./api-security";

describe("resolveApiTier", () => {
  test("non-api paths are never limited", () => {
    expect(resolveApiTier("/")).toBeNull();
    expect(resolveApiTier("/login")).toBeNull();
    expect(resolveApiTier("/users/someone/posts")).toBeNull();
  });

  test("health endpoint is exempt", () => {
    expect(resolveApiTier("/api/health")).toBeNull();
  });

  test("auth proxy is exempt; the auth service owns its own limits", () => {
    // Every authenticated render calls get-session and the session-events
    // stream is long-lived. Counting these here starved unrelated routes
    // (like POST /api/push/device) out of the shared per-IP "api" bucket.
    expect(resolveApiTier("/api/auth/get-session")).toBeNull();
    expect(resolveApiTier("/api/auth/session-events")).toBeNull();
    expect(resolveApiTier("/api/auth/sign-out")).toBeNull();
  });

  test("media gets the highest limit", () => {
    const tier = resolveApiTier("/api/media/cmt123");
    expect(tier?.bucket).toBe("media");
    expect(tier?.limitPerMinute).toBeGreaterThan(300);
  });

  test("uploads get the tightest per-ip limit", () => {
    const tier = resolveApiTier("/api/upload");
    expect(tier?.bucket).toBe("upload");
    expect(tier?.limitPerMinute).toBeLessThan(60);
  });

  test("a full video can refresh every URL without consuming the album completion budget", () => {
    expect(resolveApiTier("/api/upload/initiate")).toEqual({
      bucket: "upload",
      limitPerMinute: 20,
    });
    expect(
      resolveApiTier("/api/upload/part")?.limitPerMinute
    ).toBeGreaterThanOrEqual(64);
    expect(resolveApiTier("/api/upload/complete")).toEqual({
      bucket: "upload-finish",
      limitPerMinute: 30,
    });
    expect(resolveApiTier("/api/upload/finalize/")?.bucket).toBe(
      "upload-finish"
    );
    expect(resolveApiTier("/api/upload/part/other")?.bucket).toBe("upload");
  });

  test("expensive reads land in the heavy tier", () => {
    for (const path of [
      "/api/search?q=a",
      "/api/posts/for-you",
      "/api/posts/latest",
      "/api/posts/trending",
      "/api/posts/following",
      "/api/gusts",
      "/api/protocols/bluesky/discover",
      "/api/protocols/bluesky/search",
      "/api/protocols/bluesky/following",
    ]) {
      expect(resolveApiTier(path)?.bucket).toBe("heavy-read");
    }
  });

  test("everything else uses the default api tier", () => {
    for (const path of [
      "/api/tags",
      "/api/notifications",
      "/api/hackernews?page=1",
      "/api/posts/cmt123/votes",
    ]) {
      expect(resolveApiTier(path)?.bucket).toBe("api");
    }
  });

  // A feed or profile view pulls one avatar per visible author. These fell
  // through to the 240/min api bucket, so a single page of images exhausted
  // the shared budget and the guard throttled the very page that triggered it.
  test("profile images share the media budget, not the default api budget", () => {
    for (const path of [
      "/api/users/avatar/user123/image",
      "/api/users/banner/user123/image",
      "/api/communities/avatar/cmt1/image",
      "/api/communities/banner/cmt1/image",
      "/api/link-preview/image",
    ]) {
      const tier = resolveApiTier(path);
      expect(tier?.bucket).toBe("media");
      expect(tier?.limitPerMinute).toBe(
        resolveApiTier("/api/media/x")?.limitPerMinute
      );
    }
  });

  // /api/users/avatar/{userId} answers JSON metadata, not image bytes. Folding
  // it into the image family gave it the looser budget and, worse, an empty
  // throttle body that a JSON caller cannot parse.
  test("profile metadata routes stay on the default api tier", () => {
    for (const path of [
      "/api/users/avatar/user123",
      "/api/users/banner/user123",
      "/api/communities/avatar/cmt1",
      "/api/communities/banner/cmt1",
      "/api/users/avatar",
      "/api/link-preview",
    ]) {
      expect(resolveApiTier(path)?.bucket).toBe("api");
    }
  });

  test("the image family does not swallow deeper paths", () => {
    for (const path of [
      "/api/users/avatar/user123/image/extra",
      "/api/users/avatar/user123/metadata",
    ]) {
      expect(resolveApiTier(path)?.bucket).not.toBe("media");
    }
  });
});
