import { expect, test } from "bun:test";

import { createPushNavigation } from "./push-navigation";

test("a new live tap supersedes a queued cold launch and cleanup cancels navigation", async () => {
  const paths: string[] = [];
  let ready = false;
  const navigation = createPushNavigation(
    (path) => paths.push(path),
    () => ready
  );
  navigation.open("/old");
  ready = true;
  navigation.open("/current");
  await Bun.sleep(150);
  expect(paths).toEqual(["/current"]);
  ready = false;
  navigation.open("/cancelled");
  navigation.cancel();
  ready = true;
  await Bun.sleep(150);
  expect(paths).toEqual(["/current"]);
});
