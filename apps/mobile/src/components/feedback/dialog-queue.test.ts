import { test, expect } from "bun:test";

import { showDialog, currentDialog, resolveDialog } from "./dialog-queue";

test("dismissal never confirms a destructive action or drains the next dialog", () => {
  let calls = 0;
  const action = {
    text: "Confirm",
    onPress: () => {
      calls += 1;
    },
  };
  showDialog("First", "", [action]);
  showDialog("Second", "", [action], { cancelable: false });
  const first = currentDialog();
  if (!first) {
    throw new Error("No dialog");
  }
  resolveDialog(first);
  resolveDialog(first, action);
  const second = currentDialog();
  if (!second) {
    throw new Error("No second dialog");
  }
  resolveDialog(second);
  expect(calls).toBe(0);
  expect(currentDialog()).toBe(second);
  resolveDialog(second, action);
  resolveDialog(second, action);
  expect(calls).toBe(1);
  expect(currentDialog()).toBeUndefined();
});
