import { expect, test } from "bun:test";

import { Decrypter, generateIdentity } from "age-encryption";

import { encryptedAccountArchive } from "./account-archive";

const snapshot = {
  format: "asm-account-export-v1",
  account: { id: "owner", email: "owner@example.test" },
  memberships: [{ name: "Private community", role: "MEMBER" }],
};

test("account file encrypts locally and keeps its key out of the request", async () => {
  const key = await generateIdentity();
  const file = await encryptedAccountArchive("owner", key, (path, options) => {
    expect(path).toBe("/api/users/me/export");
    expect(options).toEqual({
      cache: "no-store",
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      headers: { "X-Export-Account": "owner" },
    });
    return Promise.resolve(Response.json(snapshot));
  });
  const encrypted = new Uint8Array(await new Response(file).arrayBuffer());
  const raw = new TextDecoder().decode(encrypted);
  expect(raw).not.toContain(key);
  expect(raw).not.toContain("owner@example.test");
  expect(raw).not.toContain("Private community");
  const wrong = new Decrypter();
  wrong.addIdentity(await generateIdentity());
  await expect(wrong.decrypt(encrypted)).rejects.toThrow();
  const reader = new Decrypter();
  reader.addIdentity(key);
  const json = await reader.decrypt(encrypted, "text");
  expect(JSON.parse(json)).toMatchObject(snapshot);
  expect(JSON.parse(json).browserPreferences).toHaveProperty("recommendations");
  expect(json).not.toContain(key);
});

test("stale accounts, expired sessions and unexpected responses produce no download", async () => {
  const key = await generateIdentity();
  await Promise.all(
    [
      Response.json({ ...snapshot, account: { id: "someone-else" } }),
      Response.json({ ...snapshot, format: "unrecognized" }),
      new Response(null, { status: 401 }),
      new Response("Sign in"),
    ].map(async (response) => {
      const result = Promise.resolve(response);
      await expect(
        encryptedAccountArchive("owner", key, () => result)
      ).rejects.toThrow();
    })
  );
});
