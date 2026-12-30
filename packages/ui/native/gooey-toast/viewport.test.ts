import { afterEach, expect, test } from "bun:test";

import { HOVER_RESUME_DELAY } from "./internal";
import { createToast, store } from "./store";
import type { ToastRecord } from "./store";
import {
  attachViewport,
  pauseStack,
  remainingTime,
  resumeStack,
} from "./viewport";

const cleanups: (() => void)[] = [];

function mount() {
  const host = { paused: false, records: [] as ToastRecord[] };
  const detach = attachViewport({
    position: "bottom-right",
    render(records, paused) {
      host.records = records;
      host.paused = paused;
    },
  });
  cleanups.push(detach);
  return { host, detach };
}

afterEach(() => {
  for (const detach of cleanups.splice(0).toReversed()) {
    detach();
  }
  store.update(() => []);
  store.position = "top-right";
});

test("only the frontmost host renders and a modal handoff keeps the same deadline", async () => {
  const main = mount();
  createToast({ title: "Posted", duration: 5000 });
  const [posted] = main.host.records;
  await Bun.sleep(20);
  const before = remainingTime(posted);
  const composer = mount();
  expect(main.host.records).toHaveLength(0);
  expect(composer.host.records).toEqual([posted]);
  expect(remainingTime(posted)).toBeLessThanOrEqual(before);
  createToast({ title: "Saved" });
  expect(main.host.records).toHaveLength(0);
  composer.detach();
  expect(main.host.records.map((record) => record.title)).toEqual([
    "Posted",
    "Saved",
  ]);
  expect(remainingTime(posted)).toBeLessThanOrEqual(before);
});

test("releasing a held stack resumes both existing and newly added toasts", async () => {
  const { host } = mount();
  createToast({ title: "First", duration: 5000 });
  pauseStack();
  const [first] = host.records;
  const remaining = remainingTime(first);
  createToast({ title: "Second", duration: 2000 });
  const [, second] = host.records;
  expect(remainingTime(second)).toBe(2000);
  resumeStack();
  pauseStack();
  await Bun.sleep(HOVER_RESUME_DELAY + 20);
  expect(remainingTime(first)).toBe(remaining);
  expect(host.paused).toBe(true);
  resumeStack();
  await Bun.sleep(HOVER_RESUME_DELAY + 20);
  expect(host.paused).toBe(false);
  expect(remainingTime(first)).toBeLessThan(remaining);
  expect(remainingTime(second)).toBeLessThan(2000);
});

test("a replaced toast cannot be dismissed by its predecessor's timer", async () => {
  const { host } = mount();
  createToast({ id: "saved", duration: 20 });
  createToast({ id: "saved", duration: null });
  createToast({ id: "timed", duration: 20 });
  await Bun.sleep(45);
  expect(host.records.map((record) => record.exiting)).toEqual([false, true]);
});
