import { expect, test } from "bun:test";

import determineBuildMatrix from "./determine-build-matrix.cjs";

interface FileChange {
  filename: string;
  changes?: number;
  patch?: string;
  status?: string;
}

async function select(files: (string | FileChange)[], source = "pr") {
  const changes = files.map((file) =>
    typeof file === "string" ? { filename: file } : file
  );
  const outputs: Record<string, string> = {};
  await determineBuildMatrix({
    context: {
      payload: source === "push" ? { after: "after", before: "before" } : {},
      repo: { owner: "asocialmedia", repo: "social" },
      sha: "after",
    },
    core: {
      info: () => {},
      setOutput: (name: string, value: string) => {
        outputs[name] = value;
      },
      warning: () => {},
    },
    github: {
      paginate: () => changes,
      rest: {
        pulls: { listFiles: () => ({ data: [] }) },
        repos: {
          compareCommitsWithBasehead: () => ({ data: { files: changes } }),
          getCommit: () => ({ data: { files: changes } }),
        },
      },
    },
    prNumber: source === "pr" ? 7 : undefined,
  });
  return outputs;
}

test("a protocols app change selects its publishable image without a mobile build", async () => {
  const outputs = await select(["apps/protocols/src/index.ts"]);
  expect(JSON.parse(outputs.matrix ?? "{}")).toEqual({
    include: [
      {
        app: "protocols",
        dockerfile: "./apps/protocols/Dockerfile",
        image: "asm-protocols",
      },
    ],
  });
  expect(outputs["selected-apps"]).toBe("protocols");
  expect(outputs["has-mobile-changes"]).toBe("false");
});

test("shared TypeScript config rebuilds the application images", async () => {
  const outputs = await select(["config/typescript/tsconfig.base.json"]);
  expect(outputs["selected-apps"]?.split(",")).toEqual([
    "web",
    "auth",
    "media",
    "protocols",
  ]);
});

const rootVersion: FileChange = {
  changes: 2,
  filename: "package.json",
  patch:
    '@@ -1,5 +1,5 @@\n {\n   "name": "@asocialmedia/social",\n-  "version": "1.12.75",\n+  "version": "1.12.80",\n   "private": true,',
  status: "modified",
};
const workspaceVersions: FileChange = {
  changes: 4,
  filename: "bun.lock",
  patch:
    '@@ -180,5 +180,5 @@\n     "apps/protocols": {\n       "name": "@asm/protocols-app",\n-      "version": "0.1.58",\n+      "version": "0.1.63",\n       "dependencies": {\n@@ -449,5 +449,5 @@\n     "packages/protocols": {\n       "name": "@asm/protocols",\n-      "version": "0.1.58",\n+      "version": "0.1.63",\n       "dependencies": {',
  status: "modified",
};

test.each(["pr", "push", "initial"])(
  "release metadata in a %s skips Android without suppressing service images",
  async (source) => {
    const outputs = await select(
      [
        "apps/protocols/src/discovery/discovery.ts",
        "packages/protocols/src/bluesky/client.ts",
        rootVersion,
        workspaceVersions,
      ],
      source
    );
    expect(outputs["has-mobile-changes"]).toBe("false");
    expect(outputs["selected-apps"]?.split(",")).toEqual([
      "web",
      "auth",
      "media",
      "protocols",
    ]);
  }
);

test.each([
  ".github/workflows/ci.yml",
  "apps/mobile/src/app/index.tsx",
  "apps/mobile/app.config.ts",
  "apps/mobile/package.json",
  "apps/mobile/scripts/android/build-android-apk.ts",
])(
  "mobile input %s still builds Android alongside version-only stamps",
  async (file) => {
    const outputs = await select([file, rootVersion, workspaceVersions]);
    expect(outputs["has-mobile-changes"]).toBe("true");
  }
);

test.each(["package.json", "bun.lock"])(
  "real dependencies in %s still build Android",
  async (filename) => {
    const file: FileChange = {
      changes: 2,
      filename,
      patch:
        '@@ -10,2 +10,2 @@\n-    "react-native": "0.87.0",\n+    "react-native": "0.88.0",',
      status: "modified",
    };
    const outputs = await select([
      file,
      rootVersion.filename === filename ? workspaceVersions : rootVersion,
    ]);
    expect(outputs["has-mobile-changes"]).toBe("true");
  }
);

test.each([
  { ...rootVersion, patch: undefined },
  { ...rootVersion, changes: 4 },
  { ...rootVersion, status: "added" },
  { ...rootVersion, changes: undefined },
  {
    ...workspaceVersions,
    changes: 2,
    patch:
      '@@ -10,2 +10,2 @@\n-      "version": "1.0.0",\n+      "version": "1.0.1",',
  },
])("unverifiable metadata retains the Android build (%j)", async (change) => {
  const outputs = await select([change]);
  expect(outputs["has-mobile-changes"]).toBe("true");
});

test("a capped push file list retains the Android build", async () => {
  const files = Array.from({ length: 298 }, (_, i) => `docs/${i}.md`);
  const outputs = await select(
    [...files, rootVersion, workspaceVersions],
    "push"
  );
  expect(outputs["has-mobile-changes"]).toBe("true");
});

test("shared protocol changes rebuild all service images", async () => {
  const outputs = await select(["packages/protocols/src/contracts.ts"]);
  expect(outputs["selected-apps"]?.split(",")).toEqual([
    "web",
    "auth",
    "media",
    "protocols",
  ]);
  expect(outputs["has-web-changes"]).toBe("true");
  expect(outputs["has-service-changes"]).toBe("true");
  expect(JSON.parse(outputs.matrix ?? "{}").include).toHaveLength(3);
});

test("web-only changes select native web builds and leave the service matrix empty", async () => {
  const outputs = await select(["apps/web/Dockerfile"]);
  expect(outputs["has-app-changes"]).toBe("true");
  expect(outputs["has-web-changes"]).toBe("true");
  expect(outputs["has-service-changes"]).toBe("false");
  expect(outputs["selected-apps"]).toBe("web");
  expect(JSON.parse(outputs.matrix ?? "{}")).toEqual({ include: [] });
});

test("unrelated docs do not publish service images", async () => {
  const outputs = await select([".github/AI_POLICY.md"]);
  expect(outputs["has-app-changes"]).toBe("false");
  expect(outputs["selected-apps"]).toBe("");
});

test("classifier code publishes from the workspace root without other service images", async () => {
  const outputs = await select([
    "services/classifier/src/main.rs",
    rootVersion,
    workspaceVersions,
  ]);
  const matrix = JSON.parse(outputs.matrix ?? "{}");
  expect(matrix.include).toContainEqual({
    app: "classifier",
    context: ".",
    dockerfile: "./services/classifier/Dockerfile",
    image: "asm-classifier",
    rust: true,
  });
  expect(outputs["selected-apps"]).toBe("classifier");
  const isolated = await select(["services/classifier/src/main.rs"]);
  expect(isolated["selected-apps"]).toBe("classifier");
  expect(isolated["has-mobile-changes"]).toBe("false");
});

test.each([
  "services/classifier/README.md",
  "services/classifier/src/inference/inference.test.ts",
  "services/classifier/scripts/benchmark.ts",
  "services/classifier/.env.development",
  "packages/protocols/src/contracts.ts",
  "bun.lock",
])(
  "unrelated input %s does not rebuild the isolated classifier",
  async (file) => {
    const outputs = await select([file]);
    expect(outputs["selected-apps"]?.split(",")).not.toContain("classifier");
  }
);

test("classifier release-only version stamps do not publish another image", async () => {
  const outputs = await select([
    { ...rootVersion, filename: "services/classifier/package.json" },
    rootVersion,
    workspaceVersions,
  ]);
  expect(outputs["selected-apps"]?.split(",")).not.toContain("classifier");
});

test("each service gets two native builds and one deployment, preserving custom contexts", async () => {
  const outputs = await select([
    "services/classifier/Dockerfile",
    "apps/media/Dockerfile",
    "apps/web/Dockerfile",
  ]);
  const services = JSON.parse(outputs.matrix ?? "{}").include as {
    app: string;
  }[];
  expect(services.map(({ app }) => app)).toEqual([
    "media",
    "classifier",
    "recsys",
    "scheduler",
  ]);
  expect(JSON.parse(outputs.platforms ?? "{}").include).toEqual(
    services.flatMap((service) => [
      { ...service, arch: "amd64", runner: "ubuntu-26.04" },
      { ...service, arch: "arm64", runner: "ubuntu-24.04-arm" },
    ])
  );
});

test.each([
  ["crates/ranking/src/lib.rs", "recsys scheduler"],
  ["crates/database/src/lib.rs", "scheduler"],
  ["crates/contracts/src/lib.rs", "classifier recsys scheduler"],
  ["crates/contracts/src/promotion.rs", "classifier recsys scheduler"],
  ["crates/telemetry/src/lib.rs", "classifier recsys scheduler"],
  ["crates/inference/src/lib.rs", "classifier"],
  [".github/workflows/ci.yml", ""],
  ["Cargo.lock", "classifier recsys scheduler"],
])("selects Rust dependents of %s once", async (filename, expected) => {
  const output = await select([filename, rootVersion]);
  expect(output["rust-services"]).toBe(expected);
});

test("Cargo stamps preserve selective builds but dependency changes rebuild all", async () => {
  const stamp = {
    filename: "Cargo.lock",
    changes: 2,
    status: "modified",
    patch:
      '@@ -1,4 +1,4 @@\n [[package]]\n name = "asm-scheduler"\n-version = "0.1.0"\n+version = "0.1.1"',
  };
  const changed = await select([stamp, "services/scheduler/Cargo.toml"]);
  const truncated = await select([{ ...stamp, changes: 4 }]);
  expect(changed["rust-services"]).toBe("scheduler");
  expect(truncated["rust-services"]).toBe("classifier recsys scheduler");
});

test("private delivery rebuilds on either service and shared credentials only when affected", async () => {
  const files = [
    "crates/relay/src/main.rs",
    "crates/directory/src/main.rs",
    "crates/credentials/src/lib.rs",
    "services/security/Dockerfile",
    "Cargo.lock",
  ];
  const outputs = await Promise.all(files.map((file) => select([file])));
  for (const output of outputs) {
    expect(output["private-delivery"]).toBe("true");
  }
  const unrelated = await select(["apps/web/src/page.tsx"]);
  expect(unrelated["private-delivery"]).toBe("false");
});
