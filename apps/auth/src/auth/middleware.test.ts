import { expect, mock, test } from "bun:test";

mock.module("./config", () => ({
  auth: {
    api: {
      getSession: () => Promise.reject(new Error("Unexpected session error")),
    },
  },
}));

const { getSessionFromRequest } = await import("./middleware");

test("fails closed when the auth API unexpectedly rejects", async () => {
  const result = await getSessionFromRequest(new Request("http://localhost"));
  expect(result).toEqual({ session: null, user: null });
});
