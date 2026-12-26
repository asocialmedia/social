import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  affectedServices,
  serviceStamp,
} from "../../.github/scripts/rust-services.cjs";

const versionLine = /^version = "(\d+\.\d+\.\d+)"$/mu;

export function bumpRustVersions(
  root: string,
  files: string[],
  bump: (version: string) => string,
  syncLock: (lock: string, versions: Map<string, string>) => string,
  git: (...args: string[]) => string = (...args) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: root });
    if (!result.success) throw new Error(result.stderr.toString());
    return result.stdout.toString();
  }
) {
  if (
    !files.some((file) =>
      /^(?:Cargo\.|rust-toolchain|services\/|crates\/)/u.test(file)
    )
  )
    return;
  const inputs = files.filter((file) => {
    if (file !== "Cargo.lock") return true;
    const patch = git("diff", "--cached", "--", file)
      .split("\n")
      .slice(4)
      .join("\n");
    return !serviceStamp(
      patch,
      patch.split("\n").filter((line) => /^[+-]/u.test(line)).length
    );
  });
  const targets = affectedServices(inputs, root);
  if (!targets.length) return;
  const writes = new Map<string, string>();
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  let lock = read("Cargo.lock");
  for (const service of targets) {
    const file = `services/${service}/Cargo.toml`;
    const manifest = read(file);
    const current = versionLine.exec(manifest)?.[1];
    if (!current) throw new Error(`Missing version in ${file}`);
    const previous = versionLine.exec(git("show", `HEAD:${file}`))?.[1];
    const classifier = "services/classifier/package.json";
    const version = previous === current ? bump(current) : current;
    writes.set(file, manifest.replace(versionLine, `version = "${version}"`));
    const entry = new RegExp(
      `^name = "asm-${service}"\\nversion = "[^"]+"`,
      "mu"
    );
    if (!entry.test(lock))
      throw new Error(`Missing asm-${service} in Cargo.lock`);
    lock = lock.replace(
      entry,
      `name = "asm-${service}"\nversion = "${version}"`
    );
    if (service === "classifier") {
      const json = read(classifier);
      const updated = json.replace(
        /^  "version": "[^"]+"/mu,
        `  "version": "${version}"`
      );
      if (JSON.parse(updated).version !== version)
        throw new Error("Invalid classifier manifest");
      writes.set(classifier, updated);
      writes.set(
        "bun.lock",
        syncLock(read("bun.lock"), new Map([["services/classifier", version]]))
      );
    }
  }
  writes.set("Cargo.lock", lock);
  const paths = [...writes.keys()];
  if (git("diff", "--name-only", "--", ...paths).trim())
    throw new Error(
      "Stage or stash unstaged Rust version metadata before committing"
    );
  for (const [file, content] of writes)
    writeFileSync(path.join(root, file), content);
  git("add", "--", ...paths);
}
