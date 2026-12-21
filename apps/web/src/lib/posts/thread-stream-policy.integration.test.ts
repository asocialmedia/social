import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";

import {
  closePrisma,
  readNetworkPreferences,
  saveNetworkPreferences,
} from "@asm/db";

import { setAdultBirthday } from "@/lib/test-support/adult-viewer";
import { disposableUsers } from "@/lib/test-support/disposable-users";

import { threadStreamContent } from "./thread-stream-policy";

const users = disposableUsers("Thread stream tests");
let viewer: string;
beforeEach(async () => {
  viewer = await users.create();
});
afterEach(users.clean);
afterAll(closePrisma);

async function setOptIn(showExplicitContent: boolean) {
  await setAdultBirthday(viewer);
  const current = await readNetworkPreferences(viewer);
  await saveNetworkPreferences(
    viewer,
    { ...current.preferences, showExplicitContent },
    current.revision
  );
}

test("response streams remove unsafe parent previews and recheck the reader's opt-in for every event", async () => {
  const response = {
    content: "A safe response",
    id: "response",
    parentPost: { content: "#porn", id: "parent" },
  };
  expect(await threadStreamContent(response, viewer, false)).toMatchObject({
    parentPost: null,
  });
  expect(
    await threadStreamContent(response.parentPost, viewer, false)
  ).toBeNull();
  await setOptIn(true);
  expect(await threadStreamContent(response, viewer, false)).toMatchObject({
    parentPost: response.parentPost,
  });
  await setOptIn(false);
  expect(await threadStreamContent(response, viewer, false)).toMatchObject({
    parentPost: null,
  });
});

test("malformed parent previews cannot bypass stream policy", async () => {
  expect(
    await threadStreamContent(
      { content: "safe", id: "response", parentPost: "#porn" },
      viewer,
      false
    )
  ).toBeNull();
});

test("legacy opt-ins and forged adult flags require an eligible birthday", async () => {
  const { preferences, revision } = await readNetworkPreferences(viewer);
  const optIn = {
    ...preferences,
    adultEligible: true,
    showExplicitContent: true,
  };
  await expect(
    saveNetworkPreferences(viewer, optIn, revision)
  ).rejects.toThrow();
  const saved = await saveNetworkPreferences(
    viewer,
    { ...preferences, birthdayInput: new Date().toISOString().slice(0, 10) },
    revision
  );
  await expect(
    saveNetworkPreferences(viewer, optIn, saved.revision)
  ).rejects.toThrow();
  await expect(
    saveNetworkPreferences(
      viewer,
      { ...preferences, birthdayInput: "1990-01-01" },
      saved.revision
    )
  ).rejects.toThrow();
  const current = await readNetworkPreferences(viewer);
  expect(current.preferences.showExplicitContent).toBe(false);
  expect(JSON.stringify(current)).not.toContain("privateBirthday");
});
