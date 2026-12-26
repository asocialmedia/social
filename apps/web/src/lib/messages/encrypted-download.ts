import { Encrypter } from "age-encryption";

export async function encryptedChatArchive(url: string, recipient: string) {
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient.trim());
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
  });
  if (
    !response.ok ||
    !response.body ||
    response.headers.get("content-type") !== "application/zip"
  ) {
    await response.body?.cancel();
    throw new Error("Export unavailable");
  }
  return encrypter.encrypt(response.body);
}

export async function boundedArchive(
  stream: ReadableStream<Uint8Array>,
  limit = 64 * 1024 * 1024
) {
  let size = 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > limit) {
          throw new RangeError("Archive exceeds browser download limit");
        }
        chunks.push(new Uint8Array(chunk));
      },
    })
  );
  return new Blob(chunks, { type: "application/octet-stream" });
}

export async function createArchiveReceiver(deviceKey?: CryptoKey) {
  const { identityToRecipient, Decrypter } = await import("age-encryption");
  let privateKey = deviceKey;
  if (!privateKey) {
    const pair = await crypto.subtle.generateKey({ name: "X25519" }, false, [
      "deriveBits",
    ]);
    ({ privateKey } = pair);
  }
  const recipient = await identityToRecipient(privateKey);
  const decrypt = async (file: Blob) => {
    if (file.size > 64 * 1024 * 1024) {
      throw new RangeError("Archive too large");
    }
    const reader = new Decrypter();
    reader.addIdentity(privateKey);
    const stream = await reader.decrypt(file.stream());
    return boundedArchive(stream);
  };
  const open = async (file: Blob) => {
    const result = await decrypt(file);
    const signature = new Uint8Array(await result.slice(0, 4).arrayBuffer());
    if (
      signature[0] !== 80 ||
      signature[1] !== 75 ||
      signature[2] !== 3 ||
      signature[3] !== 4
    ) {
      throw new Error("Expected a ZIP archive");
    }
    return result;
  };
  return {
    recipient,
    open,
    async view(file: Blob) {
      const { parseHistory } = await import("./secure/archive");
      return parseHistory(await decrypt(file));
    },
  };
}
