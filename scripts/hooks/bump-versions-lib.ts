import { constants } from "node:fs";
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { bumpRustVersions } from "./rust-versions";

const packagesRegex = /^packages\/(?<package>[^/]+)/;
const appsRegex = /^apps\/(?<package>[^/]+)/;

export interface PackageJson {
  version: string;
  [key: string]: unknown;
}

export interface AppJson {
  expo?: {
    version?: string;
    [key: string]: unknown;
  };
  version?: string;
  [key: string]: unknown;
}

export interface BumpContext {
  fileExists: (pkgPath: string) => Promise<boolean>;
  // Runs the repo formatter over the files the bump rewrote. JSON.stringify
  // always expands arrays, while oxfmt collapses short ones - without this the
  // bump and the very next `lint` command disagree, leaving the tree dirty
  // after every commit. Optional so tests can omit it.
  formatFiles?: (filePaths: string[]) => Promise<void>;
  getStagedFiles: () => Promise<string[]>;
  readLockfile?: (lockPath: string) => Promise<string>;
  readPackageJson: (pkgPath: string) => Promise<PackageJson>;
  readAppJson?: (appPath: string) => Promise<AppJson>;
  stageFile: (filePath: string) => Promise<void>;
  writeLockfile?: (lockPath: string, content: string) => Promise<void>;
  writePackageJson: (pkgPath: string, pkg: PackageJson) => Promise<void>;
  writeAppJson?: (appPath: string, app: AppJson) => Promise<void>;
}

// The lockfile is JSONC (bun writes trailing commas), so parse-and-reserialize
// would reformat the whole file. Target the workspace blocks textually instead.
export const LOCKFILE_PATH = "bun.lock";

/**
 * Rewrites the recorded `version` of each workspace block in a bun.lock string.
 * Only the first `"version"` after the workspace's own block header is touched,
 * which is the workspace version, never a dependency range.
 */
export function updateLockfileWorkspaceVersions(
  content: string,
  versions: Map<string, string>
): string {
  let updated = content;

  for (const [workspacePath, version] of versions) {
    const blockStart = updated.indexOf(`"${workspacePath}": {`);
    if (blockStart === -1) {
      continue;
    }

    const versionKey = '"version": "';
    const valueStart =
      updated.indexOf(versionKey, blockStart) + versionKey.length;
    if (valueStart < versionKey.length) {
      continue;
    }

    const valueEnd = updated.indexOf('"', valueStart);
    if (valueEnd === -1) {
      continue;
    }

    updated = `${updated.slice(0, valueStart)}${version}${updated.slice(valueEnd)}`;
  }

  return updated;
}

interface GitCommandResult {
  exitCode: number;
  stderr: string;
  stdout: string;
}

export function bumpPatchVersion(version: string): string {
  const parts = version.split(".").map((part) => Math.trunc(Number(part)));

  if (
    parts.length !== 3 ||
    parts.some((part) => Number.isNaN(part) || part < 0)
  ) {
    throw new Error(`Invalid version format: ${version}`);
  }

  let [major, middle, patch] = parts;
  patch += 1;

  if (patch > 99) {
    patch = 0;
    middle += 1;
    if (middle > 99) {
      middle = 0;
      major += 1;
    }
  }

  return `${major}.${middle}.${patch}`;
}

export function determineChangedPackages(stagedFiles: string[]): Set<string> {
  const changedPackages = new Set<string>();

  for (const file of stagedFiles) {
    if (file.startsWith("packages/")) {
      const match = file.match(packagesRegex);
      if (match?.groups?.package) {
        changedPackages.add(match.groups.package);
      }
      continue;
    }

    if (file.startsWith("apps/")) {
      const match = file.match(appsRegex);
      if (match?.groups?.package) {
        changedPackages.add(match.groups.package);
      }
    }
  }

  return changedPackages;
}

export function hasRootChanges(stagedFiles: string[]): boolean {
  return stagedFiles.some(
    (file) => !(file.startsWith("packages/") || file.startsWith("apps/"))
  );
}

export function getVersionTargets(changedPackages: Set<string>): string[] {
  const targets = new Set<string>(["package.json"]);

  for (const pkg of changedPackages) {
    targets.add(path.posix.join("packages", pkg, "package.json"));
    targets.add(path.posix.join("apps", pkg, "package.json"));
  }

  return [...targets];
}

export function getAppJsonTargets(changedPackages: Set<string>): string[] {
  const targets = new Set<string>();

  for (const pkg of changedPackages) {
    targets.add(path.posix.join("apps", pkg, "app.json"));
  }

  return [...targets];
}

function getAppJsonVersion(app: AppJson): string | undefined {
  return (
    app.expo?.version ??
    (typeof app.version === "string" ? app.version : undefined)
  );
}

const MOBILE_PACKAGE_PATH = "apps/mobile/package.json";
const MOBILE_APP_JSON_PATH = "apps/mobile/app.json";

async function readPackageTargets(
  targets: string[],
  context: BumpContext
): Promise<Map<string, PackageJson>> {
  const packages = new Map<string, PackageJson>();

  for (const target of targets) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await context.fileExists(target))) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const pkg = await context.readPackageJson(target);
    if (typeof pkg.version !== "string") {
      throw new TypeError(`Missing version in ${target}`);
    }
    packages.set(target, pkg);
  }

  return packages;
}

async function readAppTargets(
  targets: string[],
  context: BumpContext
): Promise<Map<string, AppJson>> {
  const apps = new Map<string, AppJson>();

  for (const target of targets) {
    // eslint-disable-next-line no-await-in-loop
    if (!(await context.fileExists(target))) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const app = context.readAppJson
      ? await context.readAppJson(target)
      : ((await context.readPackageJson(target)) as unknown as AppJson);
    if (typeof getAppJsonVersion(app) !== "string") {
      throw new TypeError(`Missing version in ${target}`);
    }
    apps.set(target, app);
  }

  return apps;
}

async function bumpVersions(
  changedPackages: Set<string>,
  context: BumpContext
): Promise<void> {
  const packageTargets = getVersionTargets(changedPackages);
  const appTargets = getAppJsonTargets(changedPackages);

  // Read and validate every manifest before writing or staging anything, so a
  // malformed target leaves the repository and index untouched.
  const packages = await readPackageTargets(packageTargets, context);
  const apps = await readAppTargets(appTargets, context);

  // Drive both mobile manifests from one canonical version so a pre-existing
  // package.json/app.json mismatch is repaired instead of carried forward.
  const mobileCanonical =
    packages.get(MOBILE_PACKAGE_PATH)?.version ??
    (apps.has(MOBILE_APP_JSON_PATH)
      ? getAppJsonVersion(apps.get(MOBILE_APP_JSON_PATH) as AppJson)
      : undefined);
  const mobileNextVersion =
    typeof mobileCanonical === "string"
      ? bumpPatchVersion(mobileCanonical)
      : undefined;

  const packageWrites = [...packages.entries()].map(([pkgPath, pkg]) => ({
    pkg: {
      ...pkg,
      version:
        pkgPath === MOBILE_PACKAGE_PATH && mobileNextVersion
          ? mobileNextVersion
          : bumpPatchVersion(pkg.version),
    },
    pkgPath,
  }));

  const appWrites = [...apps.entries()].map(([appPath, app]) => {
    const nextVersion =
      appPath === MOBILE_APP_JSON_PATH && mobileNextVersion
        ? mobileNextVersion
        : bumpPatchVersion(getAppJsonVersion(app) as string);

    if (app.expo && typeof app.expo.version === "string") {
      return {
        app: { ...app, expo: { ...app.expo, version: nextVersion } },
        appPath,
      };
    }
    if (typeof app.version === "string") {
      return { app: { ...app, version: nextVersion }, appPath };
    }
    return { app, appPath };
  });

  // Only now touch disk and the index.
  const writtenFiles: string[] = [];
  for (const { pkg, pkgPath } of packageWrites) {
    // eslint-disable-next-line no-await-in-loop
    await context.writePackageJson(pkgPath, pkg);
    // eslint-disable-next-line no-await-in-loop
    await context.stageFile(pkgPath);
    writtenFiles.push(pkgPath);
  }

  // Keep the committed lockfile's workspace versions in step with the manifests
  // it mirrors, otherwise every commit leaves the lock recording the previous
  // release and tools that read workspace metadata report the wrong version.
  if (context.readLockfile && context.writeLockfile) {
    const lockVersions = new Map<string, string>();
    for (const { pkg, pkgPath } of packageWrites) {
      const workspacePath = path.posix.dirname(pkgPath);
      if (workspacePath !== ".") {
        lockVersions.set(workspacePath, pkg.version);
      }
    }

    if (lockVersions.size > 0 && (await context.fileExists(LOCKFILE_PATH))) {
      const lockContent = await context.readLockfile(LOCKFILE_PATH);
      const nextLockContent = updateLockfileWorkspaceVersions(
        lockContent,
        lockVersions
      );
      if (nextLockContent !== lockContent) {
        await context.writeLockfile(LOCKFILE_PATH, nextLockContent);
        await context.stageFile(LOCKFILE_PATH);
      }
    }
  }

  for (const { app, appPath } of appWrites) {
    if (context.writeAppJson) {
      // eslint-disable-next-line no-await-in-loop
      await context.writeAppJson(appPath, app);
    } else {
      // eslint-disable-next-line no-await-in-loop
      await context.writePackageJson(appPath, app as unknown as PackageJson);
    }
    // eslint-disable-next-line no-await-in-loop
    await context.stageFile(appPath);
    writtenFiles.push(appPath);
  }

  // Format, then re-stage, so the committed bytes are the formatter's output
  // and `lint` (which runs later in the same pre-commit) has nothing left to
  // change. Re-staging is needed because the formatter rewrites bytes that were
  // already staged above. A formatter failure is re-thrown after re-staging so
  // the index still matches the worktree while the hook aborts loudly instead
  // of committing unformatted bytes as though formatting had succeeded.
  if (context.formatFiles && writtenFiles.length > 0) {
    let formatError: unknown;
    try {
      await context.formatFiles(writtenFiles);
    } catch (error) {
      formatError = error;
    }
    for (const filePath of writtenFiles) {
      // eslint-disable-next-line no-await-in-loop
      await context.stageFile(filePath);
    }
    if (formatError) {
      throw formatError;
    }
  }
}

export async function runBumpVersionWithContext(context: BumpContext) {
  const stagedFiles = await context.getStagedFiles();
  const changedPackages = determineChangedPackages(stagedFiles);
  const rootChanged = hasRootChanges(stagedFiles);

  if (changedPackages.size > 0 || rootChanged) {
    await bumpVersions(changedPackages, context);
  }
}

async function runGitCommand(
  repoRoot: string,
  args: string[]
): Promise<GitCommandResult> {
  const proc = Bun.spawn(["git", ...args], {
    cwd: repoRoot,
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { exitCode, stderr, stdout };
}

async function getGitRepoRoot(): Promise<string> {
  const proc = Bun.spawn(["git", "rev-parse", "--show-toplevel"], {
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(`Failed to resolve repository root: ${stderr.trim()}`);
  }

  const repoRoot = stdout.trim();
  if (!repoRoot) {
    throw new Error("Failed to resolve repository root path");
  }

  return repoRoot;
}

function createRuntimeContext(repoRoot: string): BumpContext {
  return {
    fileExists: async (pkgPath) => {
      try {
        await access(path.join(repoRoot, pkgPath), constants.F_OK);
        return true;
      } catch {
        return false;
      }
    },
    // Run the repo's formatter so bump output matches what `lint` expects.
    // A formatter failure aborts the hook: the bumped files are still staged
    // (the caller re-stages them), but the error propagates instead of
    // committing raw bytes as though formatting had succeeded.
    formatFiles: async (filePaths) => {
      const oxfmt = path.join(repoRoot, "node_modules", ".bin", "oxfmt");
      // Untyped `let` so the spawn result keeps its pipe-narrowed type (an
      // explicit `ReturnType<typeof Bun.spawn>` widens stderr/stdout back to
      // `number | ReadableStream | undefined`).
      // eslint-disable-next-line no-undef-init -- intentional evolving-let
      let proc;
      try {
        proc = Bun.spawn([oxfmt, "--write", ...filePaths], {
          cwd: repoRoot,
          stderr: "pipe",
          stdout: "pipe",
        });
      } catch (error) {
        throw new Error(
          `Formatter unavailable (${oxfmt}): ${error instanceof Error ? error.message : String(error)}`
        );
      }
      const [stderr, exitCode] = await Promise.all([
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      if (exitCode !== 0) {
        const detail = stderr.trim();
        throw new Error(
          `Formatter failed (oxfmt exit ${exitCode})${detail ? `: ${detail}` : ""}`
        );
      }
    },
    getStagedFiles: async () => {
      const result = await runGitCommand(repoRoot, [
        "diff",
        "--cached",
        "--name-only",
      ]);

      if (result.exitCode !== 0) {
        throw new Error(`Failed to read staged files: ${result.stderr.trim()}`);
      }

      return result.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    },
    readPackageJson: async (pkgPath) => {
      const content = await readFile(path.join(repoRoot, pkgPath), "utf-8");
      return JSON.parse(content) as PackageJson;
    },
    readAppJson: async (appPath) => {
      const content = await readFile(path.join(repoRoot, appPath), "utf-8");
      return JSON.parse(content) as AppJson;
    },
    readLockfile: (lockPath) =>
      readFile(path.join(repoRoot, lockPath), "utf-8"),
    stageFile: async (filePath) => {
      const result = await runGitCommand(repoRoot, ["add", filePath]);
      if (result.exitCode !== 0) {
        throw new Error(
          `Failed to stage ${filePath}: ${result.stderr.trim() || result.stdout.trim()}`
        );
      }
    },
    writePackageJson: async (pkgPath, pkg) => {
      await writeFile(
        path.join(repoRoot, pkgPath),
        `${JSON.stringify(pkg, null, 2)}\n`
      );
    },
    writeAppJson: async (appPath, app) => {
      await writeFile(
        path.join(repoRoot, appPath),
        `${JSON.stringify(app, null, 2)}\n`
      );
    },
    writeLockfile: async (lockPath, content) => {
      await writeFile(path.join(repoRoot, lockPath), content);
    },
  };
}

export async function runBumpVersions() {
  const repoRoot = await getGitRepoRoot();
  const context = createRuntimeContext(repoRoot);
  bumpRustVersions(
    repoRoot,
    await context.getStagedFiles(),
    bumpPatchVersion,
    updateLockfileWorkspaceVersions
  );
  await runBumpVersionWithContext(context);
}
