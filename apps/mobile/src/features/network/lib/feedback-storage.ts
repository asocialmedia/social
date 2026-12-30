import { emptySnapshot } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";

import { createFeedbackJournal } from "./feedback-journal";
import type { FeedbackDisk } from "./feedback-journal";

function storage(channel: "native" | "signed"): FeedbackDisk {
  const name = `feedback-${channel}-v1`;
  const key = `asm.${name}`;
  return {
    async read() {
      const saved = await readSnapshot<string>(name);
      return saved.entries.pending?.data;
    },
    async write(data) {
      const saved = emptySnapshot<string>();
      if (data) {
        saved.entries.pending = { data, fetchedAt: Date.now() };
      }
      await writeSnapshot(name, saved);
    },
    async readKey() {
      const secure = await import("expo-secure-store");
      return secure.getItemAsync(key);
    },
    async writeKey(value) {
      const secure = await import("expo-secure-store");
      if (!value) {
        await secure.deleteItemAsync(key);
        return;
      }
      await secure.setItemAsync(key, value, {
        keychainAccessible: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    },
    async random(size) {
      const crypto = await import("expo-crypto");
      return crypto.getRandomBytesAsync(size);
    },
  };
}
const disks = { native: storage("native"), signed: storage("signed") };
export function feedbackStorage(
  channel: keyof typeof disks,
  origin: string,
  viewer: string,
  session: string
) {
  return createFeedbackJournal(
    disks[channel],
    JSON.stringify([1, channel, origin, viewer, session])
  );
}
