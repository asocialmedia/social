import { constants } from "node:fs";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

export async function readDevMarker(root: string) {
  const current = path.join(root, ".cache", "dev-init");
  const legacy = path.join(root, ".dev-init");
  await mkdir(path.dirname(current), { recursive: true });
  try {
    await copyFile(legacy, current, constants.COPYFILE_EXCL);
  } catch (error) {
    if (!(
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "EEXIST")
    )) {
      throw error;
    }
  }
  try {
    const contents = await readFile(current, "utf8");
    await rm(legacy, { force: true });
    return contents;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}
