import { measureLatency } from "./local-latency";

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
    payload: { type: "text"; content: string }
  ) => Promise<Row>,
  read: () => Promise<{ messages: Row[] }>,
  decrypt: (row: Row) => Promise<{ type: string; content?: unknown }>
) {
  const ids: string[] = [];

  // Two warmups plus 18 timed sends stay within the Den burst limit.
  await measureLatency(
    `${label} send to acknowledgement`,
    async (index) => {
      const row = await send(index, { type: "text", content: content(index) });
      if (!row.id || row.ratchetIndex !== index) {
        throw new Error("Wrong acknowledgement");
      }
      ids.push(row.id);
    },
    18
  );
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
