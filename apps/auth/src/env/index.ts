import { existsSync } from "node:fs";
import path from "node:path";

import { config as loadEnv } from "dotenv";

function findRootEnvFile(): string | null {
  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, ".env");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

export function loadRootEnv(): void {
  const rootEnv = findRootEnvFile();
  if (rootEnv) {
    loadEnv({ override: true, path: rootEnv, quiet: true });
  }

  const nodeEnv = process.env.NODE_ENV ?? "development";
  if (nodeEnv === "development") {
    const local = path.join(process.cwd(), ".env.development.local");
    if (existsSync(local)) {
      loadEnv({ override: false, path: local, quiet: true });
    }
  }
  const appEnv = path.join(process.cwd(), `.env.${nodeEnv}`);
  if (existsSync(appEnv)) {
    // Fill in dev-only values without clobbering real secrets already loaded
    // from the root .env. The committed .env.development keeps empty
    // placeholders (RESEND_API_KEY=) for vars that only live in the local,
    // gitignored .env; overriding here would wipe the real value to "".
    loadEnv({ override: false, path: appEnv, quiet: true });
  }
}
