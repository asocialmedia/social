import { expect, mock, test } from "bun:test";

const actions: string[] = [];
const thumbnail = { width: 320, height: 180 };
const generate = mock(() => [thumbnail]);
const createPlayer = mock(() => ({
  generateThumbnailsAsync: generate,
  replaceAsync: ({ uri }: { uri: string }) => {
    actions.push(uri);
    if (uri === "unsupported") {
      throw new Error("Unknown format");
    }
  },
  release: () => actions.push("released"),
}));
mock.module("expo-video", () => ({ createVideoPlayer: createPlayer }));
const { queueVideoFrame } = await import("./queue-video-frame");

const keep = () => true;

test("thumbnail extraction is serial, releases failed clips, and skips removed attachments", async () => {
  const display = mock();
  await Promise.all([
    queueVideoFrame("unsupported", keep, display),
    queueVideoFrame("removed", () => false, display),
    queueVideoFrame("clip", keep, display),
  ]);
  expect(actions).toEqual(["unsupported", "released", "clip", "released"]);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledWith(0, { maxWidth: 320, maxHeight: 240 });
  expect(display).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledWith(thumbnail);
});

test("discard a late frame if the clip was removed during extraction", async () => {
  const display = mock();
  let active = true;
  generate.mockImplementationOnce(() => {
    active = false;
    return [thumbnail];
  });
  await queueVideoFrame("late", () => active, display);
  expect(display).not.toHaveBeenCalled();
  expect(actions.slice(-2)).toEqual(["late", "released"]);
});
