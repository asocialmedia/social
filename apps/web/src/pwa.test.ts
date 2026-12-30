import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import sharp from "sharp";

function publicAsset(path: string) {
  return fileURLToPath(new URL(`../public${path}`, import.meta.url));
}

interface ManifestImage {
  src: string;
  sizes: string;
  type: string;
}

const manifest: {
  icons: (ManifestImage & { purpose?: string })[];
  screenshots: (ManifestImage & { form_factor: string; label: string })[];
} = await Bun.file(publicAsset("/site.webmanifest")).json();

test("installation uses a dedicated maskable icon alongside regular icons", async () => {
  const maskable = manifest.icons.find((icon) => icon.purpose === "maskable");
  expect(maskable?.src).toBe("/favicon/maskable_icon.png");
  const regular = manifest.icons.filter(
    (icon) => !icon.purpose || icon.purpose === "any"
  );
  expect(regular.map((icon) => icon.sizes)).toEqual(
    expect.arrayContaining(["192x192", "512x512"])
  );
  expect(regular.map((icon) => icon.src)).not.toContain(maskable?.src);

  await Promise.all(manifest.icons.map(verifyImage));
});

async function verifyImage(image: ManifestImage) {
  const { width, height, format } = await sharp(
    publicAsset(image.src)
  ).metadata();
  expect(image.sizes).toBe(`${width}x${height}`);
  expect(image.type).toBe(`image/${format}`);
  return { width, height };
}

test("installation screenshots match their labels, form factors and file metadata", async () => {
  expect(manifest.screenshots.map((image) => image.form_factor)).toEqual(
    expect.arrayContaining(["narrow", "wide"])
  );
  await Promise.all(
    manifest.screenshots.map(async (image) => {
      const { width, height } = await verifyImage(image);
      expect(image.label.trim().length).toBeGreaterThan(0);
      expect(image.form_factor).toBe(width > height ? "wide" : "narrow");
    })
  );
});

test("push keeps the full-color icon and uses a white badge with transparency", async () => {
  const showNotification = mock(
    (_title: string, _options: { badge: string; icon: string }) =>
      Promise.resolve()
  );
  const event = {
    data: { json: () => ({ title: "New reply" }) },
    waitUntil: mock(),
  };
  const listeners = new Map<string, (push: typeof event) => void>();
  const worker = await Bun.file(publicAsset("/sw.js")).text();
  runInNewContext(worker, {
    self: {
      addEventListener: listeners.set.bind(listeners),
      registration: { showNotification },
    },
  });
  listeners.get("push")?.(event);
  expect(showNotification).toHaveBeenCalledTimes(1);
  const [[, options]] = showNotification.mock.calls;
  expect(options.icon).toBe("/favicon/android-chrome-192x192.png");
  expect(options.badge).toBe("/favicon/notification-badge.png");
  const { channels } = await sharp(publicAsset(options.badge)).stats();
  expect(channels.slice(0, 3).map(({ min }) => min)).toEqual([255, 255, 255]);
  expect(channels[3]).toMatchObject({ min: 0, max: 255 });
});

test("browser push shows public images and silences only a focused matching conversation", async () => {
  const worker = await Bun.file(publicAsset("/sw.js")).text();
  const showNotification = mock(
    (_title: string, _options: { image?: string }) => Promise.resolve()
  );
  const client = {
    url: "https://social.test/messages?c=room",
    visibilityState: "visible",
    focused: true,
  };
  const listeners = new Map<
    string,
    (event: {
      data: { json: () => unknown };
      waitUntil: (value: Promise<void>) => void;
    }) => void
  >();
  runInNewContext(worker, {
    URL,
    TextEncoder,
    crypto,
    self: {
      location: { origin: "https://social.test" },
      clients: { matchAll: () => [client] },
      addEventListener: listeners.set.bind(listeners),
      registration: { showNotification },
    },
  });
  function send(path: string, image?: string, focus?: string) {
    let task: Promise<void> | undefined;
    listeners.get("push")?.({
      data: { json: () => ({ path, image, focus }) },
      waitUntil(value) {
        task = value;
      },
    });
    return task;
  }
  await send("/messages?c=room");
  const digest = new Bun.CryptoHasher("sha256")
    .update("salt:room")
    .digest("hex");
  await send("/messages", undefined, `salt.${digest}`);
  expect(showNotification).toHaveBeenCalledTimes(0);
  await send("/messages?c=other");
  client.focused = false;
  await send("/messages?c=room");
  expect(showNotification).toHaveBeenCalledTimes(2);
  await send("/posts/1", "https://social.test/api/media/one?thumb=1");
  await send("/posts/2", "https://elsewhere.test/api/media/one");
  expect(showNotification.mock.calls[2][1].image).toContain("thumb=1");
  expect(showNotification.mock.calls[3][1].image).toBeUndefined();
});
