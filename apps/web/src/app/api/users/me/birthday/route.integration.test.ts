import { afterAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  readNetworkPreferences,
  saveNetworkPreferences,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Birthday privacy");
let viewer = "";
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET } = await import("./route");
afterAll(async () => {
  await users.clean();
  await closePrisma();
});
test("only the session owner can read a birthday and it never enters feed preferences", async () => {
  const guest = await GET();
  expect(guest.status).toBe(401);
  viewer = await users.create();
  const { preferences, revision } = await readNetworkPreferences(viewer);
  await saveNetworkPreferences(
    viewer,
    { ...preferences, birthdayInput: "1999-04-18" },
    revision
  );
  const own = await GET();
  expect(own.headers.get("cache-control")).toContain("no-store");
  expect(await own.json()).toEqual({ birthday: "1999-04-18" });
  expect(JSON.stringify(await readNetworkPreferences(viewer))).not.toContain(
    "1999-04-18"
  );
  viewer = await users.create();
  const other = await GET();
  expect(await other.json()).toEqual({ birthday: null });
});
