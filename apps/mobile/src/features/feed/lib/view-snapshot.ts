import { emptySnapshot } from "@/lib/cache/persistent-cache";
import { readSnapshot, writeSnapshot } from "@/lib/cache/persistent-file";

const name = "pending-views-v1";
interface Snapshot {
  viewerId: string;
  apiBase: string;
  rows: [string, number][];
}
export interface ViewStorage {
  read: () => Promise<Snapshot | undefined>;
  write: (snapshot: Snapshot | undefined) => Promise<void>;
}

export const viewStorage: ViewStorage = {
  async read() {
    const snapshot = await readSnapshot<Snapshot>(name);
    return snapshot.entries.pending?.data;
  },
  async write(data) {
    const snapshot = emptySnapshot<Snapshot>();
    if (data) {
      snapshot.entries.pending = { data, fetchedAt: Date.now() };
    }
    await writeSnapshot(name, snapshot);
  },
};
