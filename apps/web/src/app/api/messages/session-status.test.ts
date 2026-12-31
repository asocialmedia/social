import { expect, mock, test } from "bun:test";

const checkSession = mock((): unknown => ({ result: null }));
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: checkSession,
}));

const { GET: activity } = await import("./events/route");
const { GET: identity } = await import("./identity/route");
const { GET: detail } = await import("./conversations/[id]/route");
const { GET: lifecycle } = await import("./conversations/[id]/lifecycle/route");
const { GET: controls } =
  await import("./conversations/[id]/lifecycle/stream/route");
const { GET: stream } = await import("./conversations/[id]/stream/route");
const { GET: history, POST: send } =
  await import("./conversations/[id]/messages/route");

const context = { params: Promise.resolve({ id: "thread" }) };
for (const [name, route] of Object.entries({
  activity,
  identity,
  detail,
  lifecycle,
  controls,
  stream,
  history,
  send,
})) {
  test.each([401, 429, 503])(
    `${name} preserves session status %i before any messaging work`,
    async (failure) => {
      checkSession.mockReturnValue(
        failure === 401
          ? { result: null }
          : { status: failure, retryAfter: "5" }
      );
      const response = await route(
        new Request("https://example.test/messages"),
        context
      );
      expect(response.status).toBe(failure);
      expect(response.headers.get("retry-after")).toBe(
        failure === 429 ? "5" : null
      );
    }
  );
}
