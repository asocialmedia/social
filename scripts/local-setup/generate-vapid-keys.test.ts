import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("local push keys stay in private overrides and cannot be overwritten by a second run", () => {
  const root = mkdtempSync(join(tmpdir(), "asm-push-"));
  try {
    const scripts = join(root, "scripts/local-setup");
    mkdirSync(scripts, { recursive: true });
    symlinkSync(
      resolve(import.meta.dir, "../../node_modules"),
      join(root, "node_modules"),
      "junction"
    );
    const file = join(scripts, "generate-vapid-keys.ts");
    copyFileSync(join(import.meta.dir, "generate-vapid-keys.ts"), file);
    const paths = ["auth", "web"].map((app) => {
      const dir = join(root, "apps", app);
      mkdirSync(dir, { recursive: true });
      return join(dir, ".env.development.local");
    });
    const [auth, web] = paths;
    if (!auth || !web) throw new Error("Missing fixture");
    writeFileSync(auth, "PORT=3001");
    const run = () =>
      spawnSync(process.execPath, [file], { cwd: root, encoding: "utf8" });
    if (process.platform !== "win32") {
      const shared = join(root, "shared.env");
      symlinkSync(shared, web);
      for (const dangling of [true, false]) {
        if (!dangling) writeFileSync(shared, "PORT=3000");
        const rejected = run();
        expect(rejected.status).not.toBe(0);
        expect(rejected.stderr).toContain("regular environment file");
        expect(readlinkSync(web)).toBe(shared);
        expect(readFileSync(auth, "utf8") === "PORT=3001").toBe(true);
        if (dangling) expect(existsSync(shared)).toBe(false);
        else expect(readFileSync(shared, "utf8")).toBe("PORT=3000");
      }
      rmSync(web);
    }
    const rollback = spawnSync(
      process.execPath,
      [
        "-e",
        `
      const {saveKeys} = await import("./scripts/local-setup/generate-vapid-keys.ts");
      const {renameSync} = require("node:fs");
      let writes = 0;
      try {
        saveKeys((from,to) => {
          if (++writes === 2) throw new Error("simulated write failure");
          renameSync(from,to);
        });
        process.exit(1);
      } catch (error) {
        if (error.message !== "simulated write failure") process.exit(2);
      }
    `,
      ],
      { cwd: root }
    );
    expect(rollback.status).toBe(0);
    expect(readFileSync(auth, "utf8") === "PORT=3001").toBe(true);
    expect(existsSync(web)).toBe(false);
    const first = run();
    expect(first.status).toBe(0);
    const pair = readFileSync(web, "utf8");
    expect(
      /^VAPID_PUBLIC_KEY="[^"]+"\nVAPID_PRIVATE_KEY="[^"]+"\n$/u.test(pair)
    ).toBe(true);
    expect(readFileSync(auth, "utf8") === "PORT=3001\n" + pair).toBe(true);
    expect(first.stdout + first.stderr).not.toContain("VAPID_PRIVATE_KEY");
    if (process.platform !== "win32") {
      for (const path of paths)
        expect(statSync(path).mode.toString(8).slice(-3)).toBe("600");
    }
    const verify = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        "-e",
        `
        const { loadEnvConfig } = require("@next/env");
        const { loadRootEnv } = await import(process.env.AUTH_LOADER);
        process.chdir("apps/auth");
        loadRootEnv();
        const { VAPID_PRIVATE_KEY: secret, VAPID_PUBLIC_KEY: publicKey } = process.env;
        if (!secret || !publicKey) process.exit(1);
        delete process.env.VAPID_PRIVATE_KEY;
        delete process.env.VAPID_PUBLIC_KEY;
        process.chdir("../web");
        const { parsedEnv } = loadEnvConfig(process.cwd(), true);
        if (parsedEnv?.VAPID_PRIVATE_KEY !== secret || parsedEnv?.VAPID_PUBLIC_KEY !== publicKey) process.exit(2);
      `,
      ],
      {
        cwd: root,
        env: {
          NODE_ENV: "development",
          AUTH_LOADER: resolve(
            import.meta.dir,
            "../../apps/auth/src/env/index.ts"
          ),
        },
      }
    );
    expect(verify.status).toBe(0);
    expect(run().status).not.toBe(0);
    expect(readFileSync(web, "utf8") === pair).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
