import { expect, test } from "bun:test";

import { searchHistory } from "./search";

const records = Array.from({ length: 162 }, (_, i) => ({
  id: String(i),
  sequence: i + 1,
  sender: "sender",
  senderDevice: "device",
  room: "room",
  peerFingerprint: "peer",
  text: i % 3 === 0 ? "Café/東京 🌠" : "other",
}));
const history = {
  latest: (room: string, before = Infinity) =>
    Promise.resolve(
      records
        .filter((row) => row.room === room && row.sequence < before)
        .slice(-50)
    ),
};

test("private search walks encrypted pages without skipping the sentinel", async () => {
  const { signal } = new AbortController();
  const hits = await searchHistory(history, "room", "京 cafe", signal);
  expect(hits.lines).toHaveLength(50);
  expect(hits.lines[0].sequence).toBe(160);
  expect(hits.before).toBe(13);
  const remaining = await searchHistory(
    history,
    "room",
    "京 café",
    signal,
    hits.before ?? undefined
  );
  expect(remaining.lines.map((item) => item.sequence)).toEqual([10, 7, 4, 1]);
  expect(remaining.before).toBeNull();
  const unrelated = await searchHistory(history, "other", "cafe", signal);
  expect(unrelated.lines).toHaveLength(0);
});
test("private search cancels and enforces shared query limits", () => {
  const controller = new AbortController();
  expect(
    searchHistory(history, "room", "x", controller.signal)
  ).rejects.toThrow();
  expect(
    searchHistory(history, "room", "🌠".repeat(257), controller.signal)
  ).rejects.toThrow();
  controller.abort();
  expect(
    searchHistory(history, "room", "cafe", controller.signal)
  ).rejects.toThrow();
});
