const { selectChangedFiles } = require("./select-changed-files.cjs");

const PRISMA_PATHS = new Set([
  "packages/db/prisma/contract.prisma",
  "packages/db/prisma.config.ts",
  "packages/db/keys.ts",
  "docker/prisma-package.json",
  "docker/prisma.lock",
  "docker/prisma-marker.sql",
  "docker/prisma-sync.dockerfile",
  "docker/prisma-sync.sh",
  "scripts/ci/prisma-sync-deploy.sh",
  "scripts/maintenance/sync-trending-scores.ts",
  "scripts/maintenance/prisma-checkpoint-upgrade.ts",
  "scripts/maintenance/prisma-legacy-marker.sql",
]);

const PRISMA_PREFIXES = ["packages/db/"];
const TRIGGER_FILES = new Set([
  "bun.lock",
  "package.json",
  "turbo.json",
  "config/typescript/tsconfig.base.json",
]);

function isPrismaSyncFile(file) {
  return (
    PRISMA_PATHS.has(file) ||
    PRISMA_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
    TRIGGER_FILES.has(file)
  );
}

module.exports = async function resolvePrismaSync({
  github,
  context,
  core,
  prNumber,
  hasAppChanges = "false",
}) {
  const { owner, repo } = context.repo;
  const { files: changedFiles, truncated } = await selectChangedFiles({
    context,
    github,
    owner,
    prNumber,
    repo,
  });

  const relevant = changedFiles.filter(isPrismaSyncFile);

  // Deploying an app is itself a reason to sync, even when the PR touched no
  // Prisma file.
  //
  // This gate used to key only on changed files, so any merge that shipped app
  // code without touching packages/db skipped the sync entirely. That is how
  // code querying message_conversation_keys.version reached production while
  // the database was still one migration behind: the DM merge failed its sync,
  // and the next apps-only merge sailed through on a schema that had never been
  // advanced. A stale schema is a property of the database, not of the diff, so
  // the deploy itself has to be what triggers the check.
  const appWillDeploy = String(hasAppChanges) === "true";

  // A capped file list could have hidden a schema change, so treat truncation as
  // "needs syncing" rather than skipping it.
  const shouldRun = truncated || appWillDeploy || relevant.length > 0;
  if (truncated) {
    core.warning(
      `Changed-file list was truncated at ${changedFiles.length}; running Prisma sync.`
    );
  }

  core.setOutput("should-run", shouldRun ? "true" : "false");
  core.setOutput("needed-files", relevant.join(", "));
  core.info(
    `Prisma sync ${shouldRun ? "needed" : "skipped"} (app deploy: ${appWillDeploy}). Changed files: ${changedFiles.join(", ")}`
  );
};

module.exports.isPrismaSyncFile = isPrismaSyncFile;
