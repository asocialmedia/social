import { expect, test } from "bun:test";

import { nativeFiles } from "./native-files";

const handle = crypto.randomUUID();
const metadata = {
  descriptor: "sensitive-key",
  sizes: { file: 524_289, thumbnail: 32 },
};
const source = { name: "private.png", uri: "content://personal/path" };
function setup() {
  const local: object[] = [];
  const remote: object[] = [];
  const config = { offline: false };
  const files = nativeFiles(
    (command) => {
      local.push(command);
      if ("op" in command) {
        switch (command.op) {
          case "prepare": {
            return Promise.resolve({ ...metadata, handle });
          }
          case "create": {
            return Promise.resolve(handle);
          }
          case "read": {
            return Promise.resolve("encoded");
          }
          default: {
            break;
          }
        }
      }
      return Promise.resolve(true);
    },
    (command) => {
      remote.push(command);
      if (config.offline) {
        return Promise.reject(new Error("offline"));
      }
      return Promise.resolve(
        "op" in command && command.op === "download"
          ? { data: "encoded" }
          : { ok: true }
      );
    }
  );
  return { files, local, remote, config };
}
test("relay uploads contain only encrypted chunks and routing fields", async () => {
  const { files, remote, local } = setup();
  expect(await files.upload("id", source)).toEqual({
    ...metadata,
    name: source.name,
  });
  expect(remote).toEqual(
    ["file", "file", "thumbnail"].map((part, i) => ({
      op: "upload",
      chunk: { part, index: i === 1 ? 1 : 0, id: "id", data: "encoded" },
    }))
  );
  expect(local.at(-1)).toEqual({ op: "remove", handle });
});
test("download descriptor and save path stay local and are used after every chunk arrives", async () => {
  const { files, remote, local } = setup();
  const directory = "content://personal/destination";
  await files.download(
    9,
    { ...metadata, name: source.name },
    "file",
    directory
  );
  expect(remote).toEqual(
    [0, 1].map((index) => ({ op: "download", seq: 9, part: "file", index }))
  );
  expect(local.at(-2)).toEqual({
    op: "save",
    handle,
    name: source.name,
    part: "file",
    descriptor: metadata.descriptor,
    directory,
  });
  expect(local.at(-1)).toEqual({ op: "remove", handle });
});
test("interrupted transfers discard ciphertext and never save partial content", async () => {
  const { files, local, config } = setup();
  config.offline = true;
  await expect(files.upload("id", source)).rejects.toThrow("offline");
  expect(local.at(-1)).toEqual({ op: "remove", handle });
  await expect(
    files.download(
      9,
      { ...metadata, name: source.name },
      "thumbnail",
      "content://personal/destination"
    )
  ).rejects.toThrow("offline");
  expect(local.slice(-2)).toEqual([{ op: "create" }, { op: "remove", handle }]);
});
