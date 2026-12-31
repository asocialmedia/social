import { measureLatency, reportLatency } from "./local-latency";

interface Row {
  ciphertext: string;
  id: string;
  iv: string;
  ratchetIndex: number;
}

const content = (index: number) => `Timing fixture ${index}`;

export async function benchmarkChatClient(
  label: string,
  send: (
    index: number,
    payload: { type: "text"; content: string },
    useSnapshot: boolean
  ) => Promise<Row>,
  read: () => Promise<{ messages: Row[] }>,
  decrypt: (row: Row) => Promise<{ type: string; content?: unknown }>
) {
  const ids: string[] = [];

  // Alternate validation strategies on the same thread with one warmup per side.
  const checked: number[] = [];
  const reused: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const useSnapshot = index % 2 === 1;
    const start = performance.now();
    // oxlint-disable-next-line no-await-in-loop -- Each message depends on its predecessor.
    const row = await send(
      index,
      { type: "text", content: content(index) },
      useSnapshot
    );
    const elapsed = performance.now() - start;
    if (!row.id || ids.includes(row.id) || row.ratchetIndex !== index) {
      throw new Error("Wrong acknowledgement");
    }
    ids.push(row.id);
    if (index >= 2) {
      (useSnapshot ? reused : checked).push(elapsed);
    }
  }
  reportLatency(`${label} send with lifecycle read`, checked);
  reportLatency(`${label} send with verified snapshot`, reused);
  await measureLatency(`${label} fetch + decrypt 20`, async () => {
    const page = await read();
    if (page.messages.length !== ids.length) {
      throw new Error("Incomplete transcript");
    }
    for (const [index, row] of page.messages.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- Measure sequential decryption on both clients.
      const payload = await decrypt(row);
      if (
        row.id !== ids[index] ||
        payload.type !== "text" ||
        payload.content !== content(index)
      ) {
        throw new Error("Incorrect transcript");
      }
    }
  });
}
