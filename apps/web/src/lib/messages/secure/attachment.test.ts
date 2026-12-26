import { test, expect } from "bun:test";

import { sealAttachment, openAttachment } from "./attachment";

test("an authenticated message binds its file and thumbnail independently", async () => {
  const file = new File(["private attachment"], "sensitive.png", {
    type: "image/png",
  });
  const thumb = new Blob(["preview"]);
  const sealed = await sealAttachment(file, thumb, (value) =>
    Promise.resolve(value)
  );
  expect(sealed.file.type).toBe("application/octet-stream");
  expect(await sealed.file.text()).not.toContain("private attachment");
  expect(new TextDecoder().decode(sealed.message)).not.toContain(file.name);
  const result = await openAttachment(sealed.message, "file", sealed.file);
  expect(await result.text()).toBe("private attachment");
  if (!sealed.thumbnail) {
    throw new Error("Missing preview");
  }
  const preview = await openAttachment(
    sealed.message,
    "thumbnail",
    sealed.thumbnail
  );
  expect(await preview.text()).toBe("preview");
  await expect(
    openAttachment(sealed.message, "file", sealed.thumbnail)
  ).rejects.toThrow();
  await expect(
    openAttachment(sealed.message, "file", sealed.file.slice(0, -1))
  ).rejects.toThrow();
  await expect(
    openAttachment(new Uint8Array(5000), "file", sealed.file)
  ).rejects.toThrow();
  await expect(
    sealAttachment(file, null, () => Promise.reject(new Error("No session")))
  ).rejects.toThrow("No session");
});
