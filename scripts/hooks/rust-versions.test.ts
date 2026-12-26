import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  bumpPatchVersion,
  updateLockfileWorkspaceVersions,
} from "./bump-versions-lib";
import { bumpRustVersions } from "./rust-versions";

test("a shared change bumps Cargo and Bun together once, even after retry", () => {
  const root = mkdtempSync(path.join(tmpdir(), "asm-versions-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
    }).toString();
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const write = (file: string, text: string) =>
    writeFileSync(path.join(root, file), text);
  try {
    git("init", "-q");
    const services = ["classifier", "recsys", "scheduler"];
    let lock = "";
    for (const service of services) {
      mkdirSync(path.join(root, "services", service), { recursive: true });
      const manifest = `[package]\nname = "asm-${service}"\nversion = "1.2.3"\n`;
      write(`services/${service}/Cargo.toml`, manifest);
      lock +=
        manifest.replace("[package]", "[[package]]") +
        'dependencies = [\n "asm-common",\n]\n';
    }
    write(
      "Cargo.lock",
      lock + '[[package]]\nname = "asm-common"\nversion = "0.1.0"\n'
    );
    write("services/classifier/package.json", '{\n  "version": "1.2.3"\n}\n');
    write("bun.lock", '{"services/classifier": {"version": "1.2.3"}}');
    git("add", ".");
    git(
      "-c",
      "user.name=CI",
      "-c",
      "user.email=ci@example.invalid",
      "commit",
      "-qm",
      "fixture"
    );
    const bump = () =>
      bumpRustVersions(
        root,
        ["crates/common/src/lib.rs"],
        bumpPatchVersion,
        updateLockfileWorkspaceVersions,
        git
      );
    bump();
    bump();
    expect(read("Cargo.lock").match(/1\.2\.4/gu)).toHaveLength(3);
    expect(read("bun.lock")).toContain("1.2.4");
    expect(read("services/classifier/package.json")).toContain("1.2.4");
    expect(git("diff", "--name-only")).toBe("");
    write("Cargo.lock", read("Cargo.lock") + "\n");
    expect(bump).toThrow("unstaged");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
