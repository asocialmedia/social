import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  digestStringAsync,
  CryptoDigestAlgorithm,
} from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as secure from "expo-secure-store";

import { extractSessionToken } from "../network/auth-headers";
import { useConnectivity } from "../network/connectivity";
import { offlinePage, cacheableBody, validSnapshot } from "./policy";

const folder = () => new Directory(Paths.cache, "offline-pages-v1");
const keyName = "asm.offline.pages.key";
let keyFlight: Promise<AESEncryptionKey> | undefined;
async function openKey() {
  const saved = await secure.getItemAsync(keyName);
  if (saved) {
    return AESEncryptionKey.import(saved, "base64");
  }
  const key = await AESEncryptionKey.generate();
  await secure.setItemAsync(keyName, await key.encoded("base64"));
  return key;
}
async function getKey() {
  try {
    return await (keyFlight ??= openKey());
  } catch (error) {
    keyFlight = undefined;
    throw error;
  }
}
let generation = 0;
export function clearPages() {
  generation += 1;
  secure.setItem("asm.offline.cutoff", String(Date.now()));
  const dir = folder();
  if (dir.exists) {
    dir.delete();
  }
}
export function pageBytes() {
  return folder().size ?? 0;
}
let lastPrune = 0;
function prune(dir: Directory) {
  if (Date.now() - lastPrune < 30_000) {
    return;
  }
  lastPrune = Date.now();
  const files = dir
    .list()
    .filter((entry): entry is File => entry instanceof File)
    .toSorted((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
  let bytes = 0;
  for (const file of files) {
    bytes += file.size;
    if (
      bytes > 24_000_000 ||
      Date.now() - (file.modificationTime ?? 0) > 86_400_000
    ) {
      file.delete();
    }
  }
}
async function save(
  response: Response,
  id: Promise<string>,
  start: number,
  version: number
) {
  try {
    const name = await id;
    const text = await response.text();
    if (!cacheableBody(text)) {
      const old = new File(folder(), name);
      if (
        version === generation &&
        old.exists &&
        (old.modificationTime ?? 0) <= start
      ) {
        old.delete();
      }
      return;
    }
    const additionalData = new TextEncoder().encode(name);
    const sealed = await aesEncryptAsync(
      new TextEncoder().encode(JSON.stringify({ text, start })),
      await getKey(),
      { additionalData }
    );
    const data = await sealed.combined("base64");
    if (version !== generation) {
      return;
    }
    const dir = folder();
    dir.create({ idempotent: true });
    const file = new File(dir, name);
    if ((file.modificationTime ?? 0) > start) {
      return;
    }
    file.write(data);
    prune(dir);
  } catch {
    // Caching is optional even on a full disk.
  }
}
async function restore(id: Promise<string>, version: number) {
  try {
    const name = await id;
    const file = new File(folder(), name);
    if (!file.exists) {
      return null;
    }
    const sealed = AESSealedData.fromCombined(await file.text());
    const bytes = await aesDecryptAsync(sealed, await getKey(), {
      additionalData: new TextEncoder().encode(name),
    });
    const { text, start } = JSON.parse(new TextDecoder().decode(bytes));
    const cutoff = Number(await secure.getItemAsync("asm.offline.cutoff"));
    if (version === generation && validSnapshot(start, cutoff, Date.now())) {
      return new Response(text, {
        headers: { "content-type": "application/json", "x-asm-offline": "1" },
      });
    }
  } catch {
    // Ignore unreadable, invalidated or unauthenticated snapshots.
  }
  return null;
}
type Transport = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;
export function offlineTransport(
  fetcher: Transport,
  origin: string
): Transport {
  return async (input, init) => {
    if (
      input instanceof Request ||
      (init?.method ?? "GET") !== "GET" ||
      !String(input).startsWith(origin)
    ) {
      return fetcher(input, init);
    }
    const page = offlinePage(new URL(String(input)), origin);
    if (!page) {
      return fetcher(input, init);
    }
    const headers = new Headers(init?.headers);
    const token =
      headers.get("authorization") ??
      extractSessionToken(headers.get("cookie") ?? "");
    if (!token && headers.get("cookie")) {
      return fetcher(input, init);
    }
    const version = generation;
    const start = Date.now();
    const id = digestStringAsync(
      CryptoDigestAlgorithm.SHA256,
      JSON.stringify([token, page])
    );
    if (useConnectivity.getState().offline && !init?.signal?.aborted) {
      const cached = await restore(id, version);
      if (
        cached &&
        !init?.signal?.aborted &&
        useConnectivity.getState().offline
      ) {
        return cached;
      }
    }
    let response: Response;
    try {
      response = await fetcher(input, init);
    } catch (error) {
      if (!init?.signal?.aborted && useConnectivity.getState().offline) {
        const cached = await restore(id, version);
        if (cached && !init?.signal?.aborted) {
          return cached;
        }
      }
      throw error;
    }
    try {
      if ([401, 403, 404, 410].includes(response.status)) {
        clearPages();
      } else if (
        response.status === 200 &&
        response.headers.get("content-type")?.includes("json")
      ) {
        void save(response.clone(), id, start, version);
      }
    } catch {
      // Always return the original network response.
    }
    return response;
  };
}
