import { expect, mock, test } from "bun:test";

const pending = () => ({ data: null, error: null, isPending: true });
const session = { value: pending(), get: mock(), set: mock() };
const read = mock(() => Promise.resolve<string | null>(null));
mock.module("@/features/auth/lib/auth-client", () => ({
  authClient: { $store: { atoms: { session } } },
  readStoredSession: read,
}));
const { hydrateSession } = await import("./startup-session");
const saved = (expiresAt: number) => ({
  session: { id: "session", expiresAt },
  user: { id: "viewer" },
});

test("local session restoration does not mount the live query", async () => {
  const data = saved(Date.now() + 60_000);
  read.mockResolvedValueOnce(JSON.stringify(data));
  await hydrateSession();
  expect(session.get).not.toHaveBeenCalled();
  expect(session.set).toHaveBeenCalledWith({
    data,
    error: null,
    isPending: false,
  });
});

test("an expired session or a sign-out during secure storage access cannot restore a viewer", async () => {
  session.set.mockClear();
  read.mockResolvedValueOnce(JSON.stringify(saved(Date.now() - 1)));
  await hydrateSession();
  read.mockResolvedValueOnce(JSON.stringify(saved(Date.now() + 60_000)));
  const restoring = hydrateSession();
  session.value = { ...pending(), isPending: false };
  await restoring;
  expect(session.set).not.toHaveBeenCalled();
});
