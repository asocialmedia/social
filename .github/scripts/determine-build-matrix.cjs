const APP_ENTRIES = [
  { app: "web", dockerfile: "./apps/web/Dockerfile", image: "asm-web" },
  { app: "auth", dockerfile: "./apps/auth/Dockerfile", image: "asm-auth" },
  {
    app: "media",
    dockerfile: "./apps/media/Dockerfile",
    image: "asm-media",
  },
  {
    app: "protocols",
    dockerfile: "./apps/protocols/Dockerfile",
    image: "asm-protocols",
  },
];

const CLASSIFIER_ENTRY = {
  app: "classifier",
  context: ".",
  dockerfile: "./services/classifier/Dockerfile",
  image: "asm-classifier",
};

function affectsClassifier({ filename }) {
  return (
    (filename.startsWith("services/classifier/src/") &&
      filename.endsWith(".rs")) ||
    filename === "services/classifier/Cargo.toml" ||
    /^crates\/(?:common|telemetry|inference)\//u.test(filename) ||
    [
      "services/classifier/Dockerfile",
      "Cargo.toml",
      "Cargo.lock",
      "rust-toolchain.toml",
    ].includes(filename)
  );
}

// Shared code or build config invalidates every image.
const TRIGGER_ALL_PREFIXES = ["packages/", "docker/"];
const TRIGGER_ALL_FILES = new Set([
  "bun.lock",
  "package.json",
  "turbo.json",
  "config/typescript/tsconfig.base.json",
]);

// Root dependency changes can affect mobile; release-only version stamps cannot.
const MOBILE_TRIGGER_FILES = new Set([
  "package.json",
  "bun.lock",
  ".github/workflows/ci.yml",
]);

function isVersionOnlyChange(file) {
  if (
    file.status !== "modified" ||
    !file.patch ||
    !Number.isInteger(file.changes)
  ) {
    return false;
  }
  const versionLine =
    file.filename === "bun.lock"
      ? /^[-+] {6}"version": "\d+\.\d+\.\d+",?$/
      : /^[-+] {2}"version": "\d+\.\d+\.\d+",?$/;
  let changed = 0;
  let workspace = false;
  for (const line of file.patch.split("\n")) {
    if (line.startsWith("@@")) {
      workspace = false;
    }
    if (/^ {5}"(?:apps|packages)\/[^"/]+": \{$/.test(line)) {
      workspace = true;
    }
    if (!line.startsWith("+") && !line.startsWith("-")) {
      continue;
    }
    if (
      !versionLine.test(line) ||
      (file.filename === "bun.lock" && !workspace)
    ) {
      return false;
    }
    changed += 1;
  }
  // A missing or truncated patch must retain the conservative build decision.
  return changed > 0 && changed === file.changes;
}

const { selectChangedFiles } = require("./select-changed-files.cjs");

module.exports = async function determineBuildMatrix({
  github,
  context,
  core,
  prNumber,
}) {
  const { owner, repo } = context.repo;

  const {
    changes,
    files: changedFiles,
    truncated,
  } = await selectChangedFiles({
    context,
    github,
    owner,
    prNumber,
    repo,
  });
  if (prNumber) {
    core.info(`Merged PR #${prNumber} changed ${changedFiles.length} files.`);
  } else {
    core.info(`Push changed ${changedFiles.length} files.`);
  }
  if (truncated) {
    // The file list was capped, so any specific change could be missing. Build
    // everything rather than guess wrong.
    core.warning(
      `Changed-file list was truncated at ${changedFiles.length}; building all targets.`
    );
  }

  const shouldBuildAll =
    truncated ||
    changes.some(
      (file) =>
        TRIGGER_ALL_PREFIXES.some((prefix) =>
          file.filename.startsWith(prefix)
        ) ||
        (TRIGGER_ALL_FILES.has(file.filename) && !isVersionOnlyChange(file))
    );

  const selectedApps = shouldBuildAll
    ? [...APP_ENTRIES]
    : APP_ENTRIES.filter(({ app }) =>
        changedFiles.some((file) => file.startsWith(`apps/${app}/`))
      );

  // The classifier builds from the Rust workspace with its own pinned model.
  if (truncated || changes.some(affectsClassifier)) {
    selectedApps.push(CLASSIFIER_ENTRY);
  }

  const hasMobileChanges =
    truncated ||
    changes.some(
      (file) =>
        file.filename.startsWith("apps/mobile/") ||
        (MOBILE_TRIGGER_FILES.has(file.filename) && !isVersionOnlyChange(file))
    );
  core.setOutput("has-mobile-changes", hasMobileChanges ? "true" : "false");
  core.info(`Mobile app changes: ${hasMobileChanges}`);

  const selectedAppNames = selectedApps.map(({ app }) => app);
  const serviceImages = selectedApps.filter(({ app }) => app !== "web");
  const platforms = serviceImages.flatMap((image) => [
    { ...image, arch: "amd64", runner: "ubuntu-26.04" },
    { ...image, arch: "arm64", runner: "ubuntu-24.04-arm" },
  ]);
  core.setOutput("platforms", JSON.stringify({ include: platforms }));
  core.setOutput("matrix", JSON.stringify({ include: serviceImages }));
  core.setOutput("has-service-changes", String(serviceImages.length > 0));
  core.setOutput("has-web-changes", String(selectedAppNames.includes("web")));
  core.setOutput("has-app-changes", String(selectedApps.length > 0));
  core.setOutput("selected-apps", selectedAppNames.join(","));
  core.info(`Selected Docker image builds: ${selectedAppNames.join(", ")}`);
};
