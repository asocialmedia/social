import { beforeEach, describe, expect, mock, test } from "bun:test";

const createCommunity = mock((input: unknown) => {
  if (
    typeof input === "object" &&
    input !== null &&
    "description" in input &&
    "slug" in input
  ) {
    return Promise.resolve({
      id: "community-1",
      name: "General",
      slug: "general",
    });
  }
  return Promise.reject(new Error("Invalid community"));
});

mock.module("@/communities/actions", () => ({ createCommunity }));
let failure: 429 | 503 | undefined;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: "user-1" } }),
  getSessionCheckFromApi: () =>
    failure
      ? { status: failure, retryAfter: "5" }
      : { result: { user: { id: "user-1" } } },
}));

const { GET, POST } = await import("./route");

beforeEach(() => {
  failure = undefined;
  createCommunity.mockClear();
});

function request(body: unknown): Request {
  return new Request("http://localhost/api/communities", {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

describe("POST /api/communities", () => {
  test("creates a community through the shared server action", async () => {
    const response = await POST(
      request({
        description: "A place to talk",
        name: "General",
        slug: "general",
        topics: ["chat"],
        type: "PUBLIC",
      })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ slug: "general" });
    expect(createCommunity).toHaveBeenCalledTimes(1);
  });

  test("returns a client error for invalid input", async () => {
    const response = await POST(request({ name: "General" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid community" });
  });
});

test.each([429, 503] as const)(
  "directory preserves a temporary auth %i",
  async (status) => {
    failure = status;
    const response = await GET(new Request("http://localhost/api/communities"));
    expect(response.status).toBe(status);
    expect(response.headers.get("retry-after")).toBe(
      status === 429 ? "5" : null
    );
  }
);
