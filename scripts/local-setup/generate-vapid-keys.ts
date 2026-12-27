import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { generateVAPIDKeys } from "web-push";

const paths = ["auth", "web"].map((app) =>
  resolve(import.meta.dir, "../../apps", app, ".env.development.local")
);
const files = paths.map((path) => ({
  path,
  text: existsSync(path) ? readFileSync(path, "utf8") : "",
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
for (const { path, text } of files) {
  if (existsSync(path)) {
    chmodSync(path, 0o600);
  }
  writeFileSync(path, (text && !text.endsWith("\n") ? "\n" : "") + pair, {
    flag: "a",
    mode: 0o600,
  });
}
process.stdout.write(
  "Saved a shared development push key pair in the ignored auth and web environment overrides.\n"
);
