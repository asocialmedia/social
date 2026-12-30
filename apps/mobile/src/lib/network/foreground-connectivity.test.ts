import { expect, mock, test } from "bun:test";

import { foregroundConnectivity } from "./foreground-connectivity";

const connected = { isConnected: true, isInternetReachable: true };
const disconnected = { isConnected: false, isInternetReachable: false };

function setup(initiallyOffline = false) {
  const read = mock(() => Promise.resolve(connected));
  const onChange = mock((_online: boolean, _announce: boolean) => {});
  const watcher = foregroundConnectivity({
    initiallyOffline,
    read,
    onChange,
    confirmAfterMs: 0,
  });
  return { ...watcher, read, onChange };
}

test("Android suspension and a transient lost network on resume stay silent", async () => {
  const watcher = setup();
  watcher.setActive(true);
  watcher.event(disconnected);
  watcher.setActive(false);
  watcher.event(disconnected);
  await Bun.sleep(5);
  expect(watcher.read).toHaveBeenCalledTimes(1);
  watcher.read.mockResolvedValueOnce(disconnected);
  watcher.setActive(true);
  await Bun.sleep(10);
  expect(watcher.read).toHaveBeenCalledTimes(3);
  expect(watcher.onChange).not.toHaveBeenCalled();
});

test("background recovery updates offline consumers without a reconnect notice", async () => {
  const watcher = setup(true);
  watcher.event(connected);
  expect(watcher.onChange).not.toHaveBeenCalled();
  watcher.setActive(true);
  await Bun.sleep(0);
  expect(watcher.onChange.mock.calls).toEqual([[true, false]]);
});

test("a sustained visible outage and its recovery are each announced once", async () => {
  const watcher = setup();
  watcher.read.mockResolvedValue(disconnected);
  watcher.setActive(true);
  watcher.event({ isConnected: true, isInternetReachable: false });
  watcher.event(disconnected);
  await Bun.sleep(10);
  watcher.event(disconnected);
  watcher.event({});
  watcher.event(connected);
  watcher.event(connected);
  expect(watcher.onChange.mock.calls).toEqual([
    [false, true],
    [true, true],
  ]);
});

test("a late confirmation cannot override a live recovery or a subsequent activation", async () => {
  const watcher = setup();
  const pending = Promise.withResolvers<typeof disconnected>();
  watcher.read
    .mockResolvedValueOnce(disconnected)
    .mockReturnValueOnce(pending.promise);
  watcher.setActive(true);
  await Bun.sleep(10);
  expect(watcher.read).toHaveBeenCalledTimes(2);
  watcher.event(connected);
  watcher.setActive(false);
  watcher.setActive(true);
  pending.resolve(disconnected);
  await Bun.sleep(5);
  expect(watcher.onChange).not.toHaveBeenCalled();
});

test("leaving while offline clears the pending notification, not the restored state", async () => {
  const watcher = setup();
  watcher.read.mockResolvedValue(disconnected);
  watcher.setActive(true);
  await Bun.sleep(10);
  watcher.setActive(false);
  watcher.read.mockResolvedValue(connected);
  watcher.setActive(true);
  await Bun.sleep(0);
  expect(watcher.onChange.mock.calls).toEqual([
    [false, true],
    [true, false],
  ]);
});
