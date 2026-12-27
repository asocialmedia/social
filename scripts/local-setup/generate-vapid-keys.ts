import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";

import { generateVAPIDKeys } from "web-push";

const paths = ["auth", "web"].map((app) =>
  resolve(import.meta.dir, "../../apps", app, ".env.development.local")
);
const files = paths.map((path) => ({
  path,
  text: existsSync(path) ? readFileSync(path, "utf8") : "",
  mode: existsSync(path) ? statSync(path).mode : undefined,
  staged: path + "." + randomUUID() + ".tmp",
}));
if (
  files.some(({ text }) =>
    /^\s*(?:export\s+)?VAPID_(?:PUBLIC|PRIVATE)_KEY\s*=/mu.test(text)
  )
) {
  throw new Error(
    "Local VAPID configuration already exists. Both files were left unchanged."
  );
}

const keys = generateVAPIDKeys();
const pair = `VAPID_PUBLIC_KEY="${keys.publicKey}"\nVAPID_PRIVATE_KEY="${keys.privateKey}"\n`;
export function saveKeys(replace = renameSync) {
  const committed: typeof files = [];
  try {
    for (const { path, staged, text } of files) {
      if (existsSync(path) && !statSync(path).isFile()) {
        throw new Error("Expected a regular environment file");
      }
      writeFileSync(
        staged,
        text + (text && !text.endsWith("\n") ? "\n" : "") + pair,
        { flag: "wx", mode: 0o600 }
      );
    }
    for (const file of files) {
      replace(file.staged, file.path);
      committed.push(file);
    }
  } catch (error) {
    for (const { path, text, mode, staged } of committed.reverse()) {
      if (mode === undefined) {
        rmSync(path);
      } else {
        writeFileSync(staged, text, { flag: "wx", mode });
        renameSync(staged, path);
      }
    }
    throw error;
  } finally {
    for (const { staged } of files) rmSync(staged, { force: true });
  }
}
if (import.meta.main) {
  saveKeys();
  process.stdout.write(
    "Saved a shared development push key pair in the ignored auth and web environment overrides.\n"
  );
}
