import { expect, mock, test } from "bun:test";

let check: unknown;
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => check,
}));
const { readViewer } = await import("./read-viewer");

test.each([429, 503])(
  "preserves a retryable %i session failure",
  async (status) => {
    check = { retryAfter: "4", status };
    const result = await readViewer();
    if (!(result instanceof Response)) {
      throw new TypeError("Unexpected authenticated user");
    }
    expect(result.status).toBe(status);
    expect(result.headers.get("retry-after")).toBe(status === 429 ? "4" : null);
    expect(result.headers.get("cache-control")).toContain("no-store");
  }
);

test("checks revocation again on the very next read", async () => {
  check = { result: { user: { id: "viewer" } } };
  expect(await readViewer()).toEqual({ id: "viewer" });
  check = { result: null };
  const revoked = await readViewer();
  expect(revoked instanceof Response && revoked.status).toBe(401);
});
