import { beforeEach, describe, expect, mock, test } from "bun:test";

const mockNetworkFeed = mock((..._args: unknown[]) =>
  Promise.resolve(Response.json({ posts: [] }))
);
const mockGetSession = mock(() => ({ user: { id: "user1" } }));
mock.module("@/lib/recommendations/network-native-feed", () => ({
  networkNativeFeed: mockNetworkFeed,
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: mockGetSession,
}));
const { GET } = await import("./route");

describe("GET /api/gusts dispatch", () => {
  beforeEach(() => {
    mockNetworkFeed.mockClear();
    mockGetSession.mockClear();
  });

  test("personalized Gusts use the same Network ranking path as fleets without requiring a client opt-in flag", async () => {
    const request = new Request(
      "http://localhost:3000/api/gusts?mode=personalized&profile=default"
    );
    await GET(request);
    expect(mockNetworkFeed).toHaveBeenCalledWith(
      request,
      expect.any(Function),
      "personalized",
      "gust"
    );
    expect(mockGetSession).not.toHaveBeenCalled();
    const resolveViewer = mockNetworkFeed.mock.calls[0]?.[1];
    if (typeof resolveViewer !== "function") {
      throw new TypeError("Expected deferred session resolution");
    }
    expect(await resolveViewer()).toBe("user1");
  });

  test.each(["", "&network=v8"])(
    "Trending Gusts retain their engagement gate with query %s",
    async (suffix) => {
      const request = new Request(
        `http://localhost:3000/api/gusts?mode=trending${suffix}`
      );
      await GET(request);
      expect(mockNetworkFeed).toHaveBeenCalledWith(
        request,
        expect.any(Function),
        "trending",
        "gust"
      );
    }
  );

  test("web Latest Gusts use the selected Network profile and a separate Gust candidate pool", async () => {
    const request = new Request(
      "http://localhost:3000/api/gusts?network=v2:default:2&profile=default"
    );
    await GET(request);
    expect(mockNetworkFeed).toHaveBeenCalledWith(
      request,
      expect.any(Function),
      "latest",
      "gust"
    );
  });
});
