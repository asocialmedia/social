// Pure decision logic for the dev database bootstrap.
//
// Every function here is side-effect free so the "should I run this?" rules can
// be unit tested without Docker, a database, or the Prisma CLI. The script that
// acts on these answers lives in dev-init.ts.
//
// Why any of this exists: `docker:dev` used to run the `init` compose profile
// (CREATE EXTENSION) plus `prisma skills sync`, `prisma contract emit` and
// `prisma db update` on every single invocation, including the common case where
// the database volume already exists and nothing changed. The Postgres volume
// persists across restarts, so all four steps were no-ops that still cost real
// wall-clock time. `.dev-init` records what was applied so a repeat start can
// skip straight to "ready".

import { createHash } from "node:crypto";

export const MARKER_VERSION = 2;

// Mirrors the extensions created by the `init` profile in
// docker/docker-compose.dev.yml. Kept as data so the check and the compose file
// can be asserted against each other in a test.
export const REQUIRED_EXTENSIONS = [
  "pgcrypto",
  "pg_stat_statements",
  "pg_trgm",
  "uuid-ossp",
] as const;

export interface InitMarker {
  /** Fingerprint of the contract source at the time the schema was applied. */
  contractFingerprint: string;
  initializedAt: string;
  /** Extensions observed present in pg_extension. */
  extensions: string[];
  version: number;
}

export type StepName = "compose" | "extensions" | "skills" | "emit" | "update";

export interface StepDecision {
  reason: string;
  run: boolean;
}

export interface ContainerInfo {
  name: string;
  ports: string;
  service: string;
  state: string;
  status: string;
}

export interface ArtefactFacts {
  /** contract.d.ts is the artefact db update and the app both consume. */
  contractDTsMtimeMs: number;
  contractJsonMtimeMs: number;
  contractSourceMtimeMs: number;
  sourceExists: boolean;
}

export interface MarkerFacts {
  /** Raw stdout of `prisma db verify --json`, or null when it could not run. */
  verifyExitCode: number | null;
}

function sha1(value: string) {
  return createHash("sha1").update(value).digest("hex");
}

export function fingerprintContract(source: string) {
  return `sha1:${sha1(source)}`;
}

// A missing or unparseable marker is never a reason to trust the database. It
// only means we have to check harder, so it falls through to the normal checks
// rather than short-circuiting to "skip".
export function parseMarker(raw: string | null): InitMarker | null {
  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const candidate = parsed as Partial<InitMarker>;
  if (
    candidate.version !== MARKER_VERSION ||
    typeof candidate.contractFingerprint !== "string" ||
    !Array.isArray(candidate.extensions)
  ) {
    return null;
  }

  return {
    contractFingerprint: candidate.contractFingerprint,
    extensions: candidate.extensions.filter(
      (value): value is string => typeof value === "string"
    ),
    initializedAt:
      typeof candidate.initializedAt === "string"
        ? candidate.initializedAt
        : "unknown",
    version: MARKER_VERSION,
  };
}

export function buildMarker(
  contractFingerprint: string,
  extensions: readonly string[]
): InitMarker {
  return {
    contractFingerprint,
    extensions: [...extensions].sort(),
    initializedAt: new Date().toISOString(),
    version: MARKER_VERSION,
  };
}

export function parseExtensionList(stdout: string): string[] {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function portValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return null;
}

function formatPortEntry(value: unknown, fallbackContainer?: string): string {
  if (typeof value === "string") {
    return value.trim();
  }
  const port = asRecord(value);
  if (!port) {
    return fallbackContainer ?? "";
  }
  const host = portValue(port.host_port ?? port.HostPort ?? port.PublishedPort);
  const container =
    portValue(port.container_port ?? port.ContainerPort ?? port.TargetPort) ??
    fallbackContainer;
  if (!container) {
    return "";
  }
  if (host === "0") {
    return "";
  }
  return host ? `${host}->${container}` : container;
}

function joinUniquePorts(entries: string[]): string {
  return [
    ...new Set(entries.map((entry) => entry.trim()).filter(Boolean)),
  ].join(", ");
}

function formatPorts(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    return joinUniquePorts(value.map((entry) => formatPortEntry(entry)));
  }
  const ports = asRecord(value);
  if (!ports) {
    return "";
  }
  const direct = formatPortEntry(ports);
  if (direct) {
    return direct;
  }
  return joinUniquePorts(
    Object.entries(ports).flatMap(([containerKey, mappings]) => {
      const container = containerKey.split("/")[0] ?? containerKey;
      if (Array.isArray(mappings)) {
        return mappings.map((mapping) => formatPortEntry(mapping, container));
      }
      if (mappings === null || mappings === undefined) {
        return [];
      }
      return [formatPortEntry(mappings, container)];
    })
  );
}

function recordName(value: unknown): string | null {
  if (Array.isArray(value)) {
    return (
      value.find((name): name is string => typeof name === "string") ?? null
    );
  }
  return typeof value === "string" ? value : null;
}

function recordString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function mapContainer(value: unknown): ContainerInfo | null {
  const raw = asRecord(value);
  if (!raw) {
    return null;
  }
  const labels = asRecord(raw.Labels);
  const labelService =
    typeof raw.Labels === "string"
      ? raw.Labels.split(",")
          .find((label) => label.startsWith("com.docker.compose.service="))
          ?.slice("com.docker.compose.service=".length)
      : labels?.["com.docker.compose.service"];
  const service =
    recordString(raw.Service) || recordString(labelService) || "unknown";
  const ports = formatPorts(raw.Publishers) || formatPorts(raw.Ports);
  return {
    name: recordName(raw.Names) ?? recordName(raw.Name) ?? service,
    ports,
    service,
    state: recordString(raw.State),
    status: recordString(raw.Status).replace(/\s+/gu, " ").trim(),
  };
}

export function parseContainerList(stdout: string): ContainerInfo[] {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }
  try {
    const records: unknown[] = trimmed.startsWith("[")
      ? (() => {
          const parsed: unknown = JSON.parse(trimmed);
          return Array.isArray(parsed) ? parsed : [];
        })()
      : trimmed
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => JSON.parse(line) as unknown);
    return records.flatMap((record) => {
      const container = mapContainer(record);
      return container ? [container] : [];
    });
  } catch {
    return [];
  }
}

export function missingExtensions(
  present: readonly string[],
  required: readonly string[] = REQUIRED_EXTENSIONS
): string[] {
  const have = new Set(present);
  return required.filter((extension) => !have.has(extension));
}

// The extension step is driven by the live database, never by the marker alone.
// A marker that survived while the volume was recreated would otherwise skip the
// extensions and let `db update` fail on a missing extension.
export function shouldInstallExtensions(
  present: readonly string[],
  required: readonly string[] = REQUIRED_EXTENSIONS
): StepDecision {
  const missing = missingExtensions(present, required);
  return missing.length === 0
    ? { reason: "all required extensions present", run: false }
    : { reason: `missing: ${missing.join(", ")}`, run: true };
}

// `prisma skills sync` copies the agent instruction files out of the installed
// Prisma packages. Those packages only change on a dependency bump, so this is
// gated on the installed ORM version rather than run unconditionally.
//
// Compare against the managed copy that `prisma skills sync` actually writes
// (packages/db/.claude/skills/... when run from packages/db). The repo-root
// .claude/skills copy is orphaned and stays stale, so gating on it re-runs the
// sync on every start even though the CLI reports "already current".
export function normalizeSkillVersion(raw: string): string {
  return raw
    .trim()
    .replace(/^[v^~>=<\s]+/, "")
    .trim();
}

export function shouldSyncSkills(
  installedOrmVersion: string,
  syncedLibraryVersion: string | null
): StepDecision {
  const installed = normalizeSkillVersion(installedOrmVersion);
  const synced =
    syncedLibraryVersion === null
      ? null
      : normalizeSkillVersion(syncedLibraryVersion);
  if (synced === installed) {
    return {
      reason: `skills already match ${installed}`,
      run: false,
    };
  }
  return {
    reason:
      synced === null
        ? "no synced skill recorded"
        : `skills at ${synced}, package at ${installed}`,
    run: true,
  };
}

// contract.json / contract.d.ts are derived from contract.prisma. Emitting them
// again when the source has not been touched is pure cost, so compare mtimes.
// Any artefact that is missing or older than the source is stale.
export function shouldEmitContract(facts: ArtefactFacts): StepDecision {
  if (!facts.sourceExists) {
    return { reason: "contract source missing", run: true };
  }
  if (facts.contractJsonMtimeMs === 0 || facts.contractDTsMtimeMs === 0) {
    return { reason: "emitted contract artefacts missing", run: true };
  }
  if (
    facts.contractJsonMtimeMs < facts.contractSourceMtimeMs ||
    facts.contractDTsMtimeMs < facts.contractSourceMtimeMs
  ) {
    return { reason: "contract source is newer than the artefacts", run: true };
  }
  return { reason: "emitted contract is up to date", run: false };
}

// The important one. `prisma db update` re-reads the contract, diffs it against
// the live database and applies the gap, which on an unchanged database is
// several seconds of planning for no operations.
//
// Two independent signals must both say "skip":
//   1. the contract source has not changed since we last applied it, and
//   2. `prisma db verify` reports the database still matches the contract.
//
// Signal 1 alone is not enough: someone can drift the database by hand without
// touching the contract, and then the fingerprint would still match while the
// schema is wrong. Signal 2 alone is not enough either, because verify passes
// against a stale contract. Requiring both means a manual fix-up is still
// repaired, and an unchanged database still costs one cheap verify.
export function shouldUpdateDatabase(input: {
  contractFingerprint: string;
  facts: MarkerFacts;
  marker: InitMarker | null;
}): StepDecision {
  const { contractFingerprint, facts, marker } = input;

  if (facts.verifyExitCode === null) {
    return { reason: "could not verify the database, updating", run: true };
  }
  // Prisma exit codes are load-bearing: 0 = matches, 4 = ran and found drift,
  // 2 = could not run at all (unreachable DB, missing contract, bad flags).
  // Lumping 2 in with "findings" hides the real cause, so name it.
  if (facts.verifyExitCode === 2) {
    return {
      reason: "db verify could not run (exit 2), updating",
      run: true,
    };
  }
  if (facts.verifyExitCode === 4) {
    return {
      reason: "db verify reported drift or a marker finding (exit 4)",
      run: true,
    };
  }
  if (facts.verifyExitCode !== 0) {
    return {
      reason: `db verify reported findings (exit ${facts.verifyExitCode})`,
      run: true,
    };
  }
  if (marker && marker.contractFingerprint !== contractFingerprint) {
    return { reason: "contract changed since the last apply", run: true };
  }

  return {
    reason: marker
      ? "database matches the contract and the contract has not changed"
      : "database matches the contract",
    run: false,
  };
}

// The init profile is only pulled in when the extension step is going to run.
// Bringing it up unconditionally meant a throwaway container spawned and exited
// on every start.
export function shouldRunInitProfile(extensions: StepDecision): StepDecision {
  return extensions.run
    ? { reason: extensions.reason, run: true }
    : { reason: "extensions already installed", run: false };
}

export function developmentInitServices(extensions: StepDecision): string[] {
  // Storage and database volumes can be reset independently.
  return [
    ...(shouldRunInitProfile(extensions).run ? ["postgres-init"] : []),
    "asmob-init",
  ];
}

export function summariseDecisions(decisions: readonly StepDecision[]): string {
  return decisions
    .map((decision) => `${decision.run ? "run" : "skip"} (${decision.reason})`)
    .join("; ");
}

// Prisma prints JSON-lines even in human mode. The last {"kind":"result"}
// line carries the structured envelope; surfacing its code/summary/why is
// what turns `error: "prisma" exited with code 2` into an actionable message.
export interface PrismaFailureSummary {
  code: string | null;
  conflicts: string[];
  diagnostics: string[];
  summary: string | null;
  why: string | null;
}

export function parsePrismaFailure(stdout: string): PrismaFailureSummary {
  const empty: PrismaFailureSummary = {
    code: null,
    conflicts: [],
    diagnostics: [],
    summary: null,
    why: null,
  };
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.startsWith("{")) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) {
      continue;
    }
    const record = parsed as {
      envelope?: {
        diagnostics?: { code?: unknown; summary?: unknown }[];
        error?: {
          code?: unknown;
          meta?: { conflicts?: { summary?: unknown }[] };
          summary?: unknown;
          why?: unknown;
        };
      };
      kind?: unknown;
    };
    if (record.kind !== "result" || !record.envelope) {
      continue;
    }
    const error = record.envelope.error;
    const conflicts = Array.isArray(error?.meta?.conflicts)
      ? error.meta.conflicts
          .map((conflict) =>
            typeof conflict.summary === "string" ? conflict.summary : ""
          )
          .filter((value) => value.length > 0)
      : [];
    const diagnostics = Array.isArray(record.envelope.diagnostics)
      ? record.envelope.diagnostics
          .map((diagnostic) => {
            const code =
              typeof diagnostic.code === "string" ? diagnostic.code : "";
            const summary =
              typeof diagnostic.summary === "string" ? diagnostic.summary : "";
            return [code, summary].filter(Boolean).join(": ") || "";
          })
          .filter((value) => value.length > 0)
      : [];
    return {
      code: typeof error?.code === "string" ? error.code : null,
      conflicts,
      diagnostics,
      summary: typeof error?.summary === "string" ? error.summary : null,
      why: typeof error?.why === "string" ? error.why : null,
    };
  }
  return empty;
}

// `db migrate --show` prints JSON-lines; the result envelope lists the
// pending migrations in order. An empty list means there is nothing formal to
// apply and the quick `db update` path is the right one.
export function parsePendingMigrations(stdout: string): string[] {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.startsWith("{")) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) {
      continue;
    }
    const record = parsed as {
      envelope?: { result?: { migrations?: { dirName?: unknown }[] } };
      kind?: unknown;
    };
    if (record.kind !== "result" || !record.envelope?.result) {
      continue;
    }
    const migrations = record.envelope.result.migrations;
    if (!Array.isArray(migrations)) {
      return [];
    }
    return migrations
      .map((migration) =>
        typeof migration.dirName === "string" ? migration.dirName : ""
      )
      .filter((name) => name.length > 0);
  }
  return [];
}

export function formatPrismaFailure(
  stdout: string,
  stderr: string,
  exitCode: number
): string {
  const parsed = parsePrismaFailure(stdout);
  const sections: string[] = [];
  if (parsed.code || parsed.summary) {
    sections.push([parsed.code, parsed.summary].filter(Boolean).join(": "));
  }
  if (parsed.why) {
    sections.push(parsed.why);
  }
  for (const conflict of parsed.conflicts.slice(0, 5)) {
    sections.push(`- ${conflict}`);
  }
  if (parsed.conflicts.length > 5) {
    sections.push(`- ... and ${parsed.conflicts.length - 5} more`);
  }
  for (const diagnostic of parsed.diagnostics.slice(0, 5)) {
    sections.push(`- ${diagnostic}`);
  }
  const detail = sections.join("\n");
  const tail = [stdout, stderr]
    .map((value) => value.trim())
    .filter(Boolean)
    .join("\n")
    .split("\n")
    .slice(-8)
    .join("\n");
  const body = detail || tail || "no output captured";
  return `(exit ${exitCode})\n${body}`;
}

export function formatComposeFailure(stdout: string, stderr: string): string {
  const detail =
    [stdout, stderr].filter(Boolean).join("\n") || "no output captured";
  if (/insufficient UIDs or GIDs|lchown .*invalid argument/.test(detail)) {
    return `${detail}\n\nRootless Podman has no usable subordinate UID/GID range. If running inside an agent sandbox or restricted user namespace, retry from a normal host terminal first. If the host also fails, configure this user's subUidRanges and subGidRanges (NixOS), or /etc/subuid and /etc/subgid. Apply the host configuration, then run \`podman system migrate\` and retry \`bun run docker:dev\`. A single-ID namespace cannot unpack the dev images.`;
  }
  if (/recover stale temp dirs:.*permission denied/.test(detail)) {
    return `${detail}\n\nPodman is blocked by a failed image extraction. Repair the reported temporary directory on the host or move it out of Podman's overlay tempdirs directory. Keep the named volumes and image storage in place.`;
  }
  return detail;
}

export function hasSubordinateIdMapping(mapping: string): boolean {
  return mapping
    .trim()
    .split("\n")
    .some((entry) => Number(entry.trim().split(/\s+/)[2]) > 1);
}
