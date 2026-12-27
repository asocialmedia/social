import { randomUUID } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";

import { generateVAPIDKeys } from "web-push";

const paths = ["auth", "web"].map((app) =>
  resolve(import.meta.dir, "../../apps", app, ".env.development.local")
);
function environmentFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) {
    throw new Error(
      "Expected a regular environment file. Linked files must be configured manually."
    );
  }
  return stat;
}

const files = paths.map((path) => {
  const stat = environmentFile(path);
  return {
    path,
    text: stat ? readFileSync(path, "utf8") : "",
    mode: stat?.mode,
    staged: path + "." + randomUUID() + ".tmp",
  };
});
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
    for (const { staged, text } of files) {
      writeFileSync(
        staged,
        text + (text && !text.endsWith("\n") ? "\n" : "") + pair,
        { flag: "wx", mode: 0o600 }
      );
    }
    for (const file of files) {
      environmentFile(file.path);
      replace(file.staged, file.path);
      committed.push(file);
    }
  } catch (error) {
    for (const { path, text, mode, staged } of committed.reverse()) {
      environmentFile(path);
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
