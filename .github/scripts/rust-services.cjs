const { readFileSync } = require("node:fs");
const path = require("node:path");

const services = ["classifier", "recsys", "scheduler"];

// Follow the workspace edges Cargo resolved, including transitive dependencies.
function affectedServices(files, root = process.cwd()) {
  const graph = new Map();
  const lock = readFileSync(path.join(root, "Cargo.lock"), "utf-8");
  for (const block of lock.split("[[package]]")) {
    const name = block.match(/^name = "asm-(?<member>[\w-]+)"/mu)?.[1];
    if (name) {
      graph.set(
        name,
        Array.from(
          block.matchAll(/^ "asm-(?<member>[\w-]+)"/gmu),
          (match) => match[1]
        )
      );
    }
  }
  const changed = new Set();
  for (const file of files) {
    if (
      [
        "Cargo.toml",
        "Cargo.lock",
        "rust-toolchain.toml",
        "services/classifier/Dockerfile",
      ].includes(file)
    ) {
      return services;
    }
    const member = file.match(
      /^(?:services|crates)\/(?<member>[^/]+)\/(?:Cargo\.toml|build\.rs|src\/.+\.rs)$/u
    )?.[1];
    if (member) {
      changed.add(member);
    }
  }
  function affected(name, seen = new Set()) {
    if (seen.has(name)) {
      return false;
    }
    seen.add(name);
    return (
      changed.has(name) ||
      !graph.has(name) ||
      graph.get(name).some((dep) => affected(dep, seen))
    );
  }
  return services.filter((name) => affected(name));
}

// Service version bumps also update Cargo.lock. Only ignore a complete patch
// where every changed line is the version of a local service.
function serviceStamp(patch, changes) {
  let local = false;
  let count = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@") || line === " [[package]]") {
      local = false;
    }
    if (line.startsWith(" name = ")) {
      local = services.some((name) => line === ` name = "asm-${name}"`);
    }
    if (!/^[+-]/u.test(line)) {
      continue;
    }
    if (!local || !/^[+-]version = "\d+\.\d+\.\d+"$/u.test(line)) {
      return false;
    }
    count += 1;
  }
  return count > 0 && count === changes;
}

module.exports = { affectedServices, serviceStamp, services };
