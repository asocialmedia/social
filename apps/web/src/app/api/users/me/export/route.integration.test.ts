import { afterAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  prisma,
  readNetworkPreferences,
  saveNetworkPreferences,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Account export");
let viewer = "";
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () =>
    viewer ? { user: { id: viewer }, token: "session-secret" } : null,
}));
const { GET } = await import("./route");
afterAll(async () => {
  await users.clean();
  await closePrisma();
});

function request(actor: string, site = "same-origin") {
  return new Request("https://app.invalid/api/users/me/export", {
    headers: { "x-export-account": actor, "sec-fetch-site": site },
  });
}

test("account snapshot requires the current owner and excludes login and storage secrets", async () => {
  const owner = await users.create();
  const peer = await users.create();
  async function expectDenied(account: string, site: string, status: number) {
    viewer = account;
    const denied = await GET(request(owner, site));
    expect(denied.status).toBe(status);
    expect(denied.headers.get("cache-control")).toContain("no-store");
    expect(await denied.text()).toBe("");
  }
  await expectDenied("", "same-origin", 401);
  await expectDenied(peer, "same-origin", 403);
  await expectDenied(owner, "cross-site", 403);
  viewer = owner;
  await prisma.orm.public.Users.where({ id: owner }).updateFirst({
    avatarKey: "storage-secret",
    googleId: "provider-secret",
  });
  const { preferences, revision } = await readNetworkPreferences(owner);
  await saveNetworkPreferences(
    owner,
    { ...preferences, birthdayInput: "1999-04-18" },
    revision
  );
  const response = await GET(request(owner));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const text = await response.text();
  expect(text).not.toContain(peer);
  expect(text).not.toContain("-secret");
  expect(JSON.parse(text)).toMatchObject({
    format: "asm-account-export-v1",
    account: {
      id: owner,
      email: `${owner}@example.test`,
      birthday: "1999-04-18",
    },
    memberships: [],
    networkPreferences: {
      showExplicitContent: preferences.showExplicitContent,
    },
  });
});
