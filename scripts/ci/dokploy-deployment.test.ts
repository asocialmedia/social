import { afterAll, beforeAll, describe, expect, jest, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bashCommand } from "../testing/bash-command";

const repositoryRoot = path.resolve(import.meta.dir, "../..");
const fakeToken = "dokploy-test-token";
const previousDeployment = [{ deploymentId: "previous", status: "done" }];

// Allow curl to exercise its configured retries against the HTTPS fixture.
jest.setTimeout(20_000);

let fixtureDirectory: string;

beforeAll(async () => {
  fixtureDirectory = await mkdtemp(path.join(tmpdir(), "asm-dokploy-tls-"));
  const certificate = Bun.spawn(
    [
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      path.join(fixtureDirectory, "key.pem"),
      "-out",
      path.join(fixtureDirectory, "cert.pem"),
    ],
    { stderr: "pipe", stdout: "ignore" }
  );
  const [status, stderr] = await Promise.all([
    certificate.exited,
    new Response(certificate.stderr).text(),
  ]);
  if (status !== 0)
    throw new Error(`Could not create fixture certificate: ${stderr}`);
  await writeFile(path.join(fixtureDirectory, "sleep"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
});

afterAll(async () => {
  if (fixtureDirectory)
    await rm(fixtureDirectory, { force: true, recursive: true });
});

interface ResponseFixture {
  body: unknown;
  status: number;
  headers?: HeadersInit;
}

function prismaTaskResponses(
  exitCode = 0,
  revision = "test-revision",
  oomKilled = exitCode === 137
): ResponseFixture[] {
  return [
    { body: { appName: "asm-prisma", serverId: null }, status: 200 },
    {
      body: [{ containerId: "abc123", name: "asm-prisma.1.new" }],
      status: 200,
    },
    {
      body: {
        Created: "2026-11-06T14:00:00Z",
        Config: { Labels: { "org.opencontainers.image.revision": revision } },
        State: {
          Status: "exited",
          Running: false,
          ExitCode: exitCode,
          OOMKilled: oomKilled,
        },
      },
      status: 200,
    },
  ];
}

async function runDeployment(
  responses: ResponseFixture[],
  options: {
    checkOnly?: boolean;
    env?: Record<string, string>;
    script?: string;
    refuseConnection?: boolean;
  } = {}
) {
  const certificate = path.join(fixtureDirectory, "cert.pem");
  const pending = [...responses];
  const calls: {
    body: string;
    method: string;
    path: string;
    token: string | null;
  }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: {
      cert: Bun.file(certificate),
      key: Bun.file(path.join(fixtureDirectory, "key.pem")),
    },
    async fetch(request) {
      const url = new URL(request.url);
      calls.push({
        body: await request.text(),
        method: request.method,
        path: url.pathname + url.search,
        token: request.headers.get("x-api-key"),
      });
      const response = pending.shift();
      if (!response)
        return new Response("Unexpected fixture request", { status: 422 });
      return Response.json(response.body, {
        headers: response.headers,
        status: response.status,
      });
    },
  });
  const origin = server.url.origin;
  const basePath = options.script?.includes("protocols")
    ? "/us-east/api"
    : "/api/";
  const baseUrl = options.env?.DOKPLOY_API_URL === "" ? "" : origin + basePath;
  if (options.refuseConnection) await server.stop(true);
  try {
    const child = Bun.spawn(
      [
        await bashCommand(),
        options.script ?? "scripts/ci/prisma-sync-deploy.sh",
        ...(options.checkOnly ? ["--check"] : []),
      ],
      {
        cwd: repositoryRoot,
        env: {
          ...process.env,
          CURL_CA_BUNDLE: certificate,
          DOKPLOY_API_TOKEN: fakeToken,
          DOKPLOY_APP_ID: "web-app",
          DOKPLOY_PRISMA_APP_ID: "prisma-app",
          GITHUB_SHA: "test-revision",
          PATH: `${fixtureDirectory}${path.delimiter}${process.env.PATH ?? ""}`,
          ...options.env,
          DOKPLOY_API_URL: baseUrl,
        },
        stderr: "pipe",
        stdout: "pipe",
      }
    );
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { calls, exitCode, stderr, stdout };
  } finally {
    await server.stop(true);
  }
}

describe("Dokploy deployment authentication", () => {
  test.each([401, 403])(
    "rejects HTTP %s before triggering Prisma sync",
    async (status) => {
      const result = await runDeployment([
        { body: { message: "Unauthorized", token: fakeToken }, status },
      ]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain(`HTTP ${status}`);
      expect(result.stderr).toContain("DOKPLOY_API_TOKEN");
      expect(result.stderr).not.toContain("did not return a JSON array");
      expect(result.stderr + result.stdout).not.toContain(fakeToken);
      expect(result.calls).toHaveLength(1);
    }
  );

  test("read-only preflight verifies the application without deploying it", async () => {
    const result = await runDeployment(
      [{ body: previousDeployment, status: 200 }],
      { checkOnly: true }
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("no deployment triggered");
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toEqual({
      body: "",
      method: "GET",
      path: "/api/deployment.all?applicationId=prisma-app",
      token: fakeToken,
    });
  });

  test("read-only preflight accepts an application with no prior deployments", async () => {
    const result = await runDeployment([{ body: [], status: 200 }], {
      checkOnly: true,
    });
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(1);
  });

  test("preflight still rejects malformed deployment records", async () => {
    const result = await runDeployment(
      [{ body: [{ status: "done" }], status: 200 }],
      { checkOnly: true }
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("without a usable deploymentId");
    expect(result.calls).toHaveLength(1);
  });

  test("rejects a redirect and does not forward credentials", async () => {
    const result = await runDeployment([
      {
        body: previousDeployment,
        status: 302,
        headers: { Location: "/unexpected" },
      },
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 302");
    expect(result.calls).toHaveLength(1);
  });

  test("rejects connection refusals", async () => {
    const result = await runDeployment([], { refuseConnection: true });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("curl exit 7");
    expect(result.calls).toHaveLength(0);
  });

  test("blocks the Prisma deploy when Dokploy cannot provide a baseline", async () => {
    const result = await runDeployment(
      Array.from({ length: 4 }, () => ({ body: {}, status: 502 }))
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 502");
    expect(result.stderr).toContain(
      "Failed to fetch the current deployment list"
    );
    expect(result.calls.map(({ method }) => method)).toEqual([
      "GET",
      "GET",
      "GET",
      "GET",
    ]);
  });

  test("does not accept a previous successful deployment as the new sync", async () => {
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: previousDeployment, status: 200 },
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...prismaTaskResponses(),
      { body: "PRISMA_SYNC_OK", status: 200 },
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("still on previous deployment");
    expect(result.stdout).toContain(
      "deployment new-sync completed successfully"
    );
    expect(
      result.calls.filter((request) => request.method === "POST")
    ).toHaveLength(1);
  }, 15_000);

  test("stops polling immediately when authentication is revoked", async () => {
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: { message: "Unauthorized" }, status: 401 },
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 401");
    expect(result.calls).toHaveLength(3);
  });

  test.each([2, 137])(
    "a completed Dokploy deployment cannot hide Prisma task exit %s",
    async (exitCode) => {
      const result = await runDeployment([
        { body: previousDeployment, status: 200 },
        { body: {}, status: 200 },
        { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
        ...prismaTaskResponses(exitCode),
      ]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("application deployments remain blocked");
      expect(result.stdout).not.toContain("completed successfully");
    }
  );

  test("an older successful image cannot satisfy the current migration deployment", async () => {
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...prismaTaskResponses(0, "older-revision"),
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...prismaTaskResponses(),
      { body: "PRISMA_SYNC_OK", status: 200 },
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "Waiting for the Prisma task for the current revision"
    );
  }, 15_000);

  test("a zero exit cannot hide an OOM-killed migration task", async () => {
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...prismaTaskResponses(0, "test-revision", true),
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("application deployments remain blocked");
    expect(result.stdout).not.toContain("completed successfully");
  });

  test.each(["discovery", "pruned-task"])(
    "retries a failed %s read without accepting an uninspected task",
    async (failure) => {
      const responses = prismaTaskResponses();
      if (failure === "discovery")
        responses.splice(1, 2, { body: {}, status: 503 });
      else {
        responses[1] = {
          body: [
            { containerId: "old123", name: "asm-prisma.1.pruned" },
            { containerId: "abc123", name: "asm-prisma.1.new" },
          ],
          status: 200,
        };
        responses[2] = {
          body: { message: "Container no longer exists" },
          status: 404,
        };
      }
      const result = await runDeployment([
        { body: previousDeployment, status: 200 },
        { body: {}, status: 200 },
        { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
        ...responses,
        { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
        ...prismaTaskResponses(),
        { body: "PRISMA_SYNC_OK", status: 200 },
      ]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(
        "Waiting for the Prisma task for the current revision"
      );
      expect(
        result.calls.filter((request) =>
          request.path.startsWith("/api/deployment.all")
        )
      ).toHaveLength(3);
    },
    15_000
  );

  test("an inspection authentication failure remains fatal", async () => {
    const responses = prismaTaskResponses();
    responses[2] = { body: { message: "Unauthorized" }, status: 401 };
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...responses,
    ]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 401");
    expect(result.stdout).not.toContain("Waiting for the Prisma task");
  });

  test("recovers from a transient polling failure while waiting for the new deployment", async () => {
    const result = await runDeployment([
      { body: previousDeployment, status: 200 },
      { body: {}, status: 200 },
      { body: {}, status: 503 },
      { body: [{ deploymentId: "new-sync", status: "done" }], status: 200 },
      ...prismaTaskResponses(),
      { body: "PRISMA_SYNC_OK", status: 200 },
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "deployment new-sync completed successfully"
    );
  }, 15_000);

  test("application deploys report authentication failure instead of success", async () => {
    const result = await runDeployment([{ body: {}, status: 401 }], {
      script: "scripts/ci/dokploy-deploy.sh",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 401");
    expect(result.stdout).not.toContain("deploy triggered");
  });

  const protocolsApplication = {
    applicationId: "us-east-protocols",
    dockerImage: "ghcr.io/asocialmedia/asm-protocols:latest",
    sourceType: "docker",
  };

  test("standby releases reject primary or public web targets", async () => {
    for (const [name, domains, allowed] of [
      ["ASM Web", [], false],
      ["ASM Web Standby", ["example.org"], false],
      ["ASM Web Standby", [], true],
    ] as const) {
      const result = await runDeployment(
        [
          {
            status: 200,
            body: {
              applicationId: "web-app",
              name,
              domains,
              dockerImage: "ghcr.io/asocialmedia/asm-web:latest",
              sourceType: "docker",
            },
          },
        ],
        {
          checkOnly: true,
          env: {
            WORKER_SERVICE: "web",
            DOKPLOY_DOCKER_IMAGE:
              "ghcr.io/asocialmedia/asm-web@sha256:" + "a".repeat(64),
          },
          script: "scripts/ci/deploy-worker-image.sh",
        }
      );
      expect(result.exitCode === 0).toBe(allowed);
      expect(result.calls).toHaveLength(1);
    }
  });

  test("classifier deployment verifies the worker image before redeploying", async () => {
    const result = await runDeployment(
      [
        {
          body: {
            applicationId: "classifier-app",
            dockerImage: "ghcr.io/asocialmedia/asm-classifier:latest",
            sourceType: "docker",
          },
          status: 200,
        },
        { body: {}, status: 200 },
      ],
      {
        env: { DOKPLOY_APP_ID: "classifier-app" },
        script: "scripts/ci/deploy-classifier.sh",
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(2);
    expect(result.calls[0]?.path).toContain("applicationId=classifier-app");
    expect(result.calls[1]?.body).toBe(
      JSON.stringify({ applicationId: "classifier-app" })
    );
  });

  test("classifier deployment rejects a different app's image without deploying", async () => {
    const result = await runDeployment(
      [
        {
          body: { ...protocolsApplication, applicationId: "classifier-app" },
          status: 200,
        },
      ],
      {
        env: { DOKPLOY_APP_ID: "classifier-app" },
        script: "scripts/ci/deploy-classifier.sh",
      }
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.calls).toHaveLength(1);
  });
  const regionalOptions = {
    env: {
      DOKPLOY_API_TOKEN: "us-east-token",
      DOKPLOY_APP_ID: protocolsApplication.applicationId,
    },
    script: "scripts/ci/deploy-protocols-region.sh",
  };

  test("regional protocols deploys use only that region's credentials and application", async () => {
    const result = await runDeployment(
      [
        { body: protocolsApplication, status: 200 },
        { body: {}, status: 200 },
      ],
      regionalOptions
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(2);
    for (const request of result.calls) {
      expect(request.token).toBe("us-east-token");
      expect(request.path).toStartWith("/us-east/api/");
    }
    expect(result.calls[0]?.path).toContain("applicationId=us-east-protocols");
    expect(result.calls[1]?.body).toBe(
      JSON.stringify({ applicationId: "us-east-protocols" })
    );
    expect(result.stdout).not.toContain("us-east-token");
  });

  test("regional preflight verifies the target without posting a deployment", async () => {
    const result = await runDeployment(
      [{ body: protocolsApplication, status: 200 }],
      { ...regionalOptions, checkOnly: true }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]?.method).toBe("GET");
  });

  for (const variable of [
    "DOKPLOY_API_URL",
    "DOKPLOY_API_TOKEN",
    "DOKPLOY_APP_ID",
  ]) {
    test(`regional deploy refuses missing ${variable} instead of silently skipping`, async () => {
      const result = await runDeployment([], {
        ...regionalOptions,
        env: { ...regionalOptions.env, [variable]: "" },
      });
      expect(result.exitCode).not.toBe(0);
      expect(result.calls).toHaveLength(0);
      expect(result.stderr).toContain(variable);
    });
  }

  for (const invalid of [
    { applicationId: "other-app" },
    { sourceType: "github" },
    { dockerImage: "ghcr.io/asocialmedia/asm-auth:latest" },
  ]) {
    test(`regional deploy refuses an unexpected target ${JSON.stringify(invalid)}`, async () => {
      const result = await runDeployment(
        [{ body: { ...protocolsApplication, ...invalid }, status: 200 }],
        regionalOptions
      );
      expect(result.exitCode).not.toBe(0);
      expect(result.calls).toHaveLength(1);
      expect(result.calls[0]?.method).toBe("GET");
    });
  }

  test("regional deploy does not post after failed authentication", async () => {
    const result = await runDeployment(
      [{ body: {}, status: 401 }],
      regionalOptions
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.calls).toHaveLength(1);
    expect(result.stderr).toContain("HTTP 401");
  });

  test("builds the Prisma image before contacting Dokploy for rollout", async () => {
    const workflow = await Bun.file(
      path.join(repositoryRoot, ".github/workflows/ci.yml")
    ).text();
    const prismaJob =
      workflow
        .split("\n  prisma-sync:")[1]
        ?.split("\n  build-mobile-apk:")[0] ?? "";
    const build = prismaJob.indexOf("- name: Build and push Prisma sync image");
    const deploy = prismaJob.indexOf(
      "run: bash scripts/ci/prisma-sync-deploy.sh\n"
    );
    expect(build).toBeGreaterThan(-1);
    expect(deploy).toBeGreaterThan(build);
    expect(prismaJob).not.toContain("prisma-sync-deploy.sh --check");
    const manualJob =
      workflow
        .split("\n  dokploy-preflight:")[1]
        ?.split("\n  prisma-sync:")[0] ?? "";
    expect(manualJob).toContain("if: github.event_name == 'workflow_dispatch'");
    expect(manualJob).toContain(
      "run: bash scripts/ci/prisma-sync-deploy.sh --check"
    );
  });

  const sampleDigest = "a".repeat(64);
  const pinnedProtocolsImage = `ghcr.io/asocialmedia/asm-protocols@sha256:${sampleDigest}`;
  const pinnedClassifierImage = `ghcr.io/asocialmedia/asm-classifier@sha256:${sampleDigest}`;
  const pinnedWebImage = `ghcr.io/asocialmedia/asm-web@sha256:${sampleDigest}`;

  test("dokploy-deploy updates dockerImage to the SHA digest before deploying", async () => {
    const result = await runDeployment(
      [
        { body: {}, status: 200 },
        { body: {}, status: 200 },
      ],
      {
        env: { DOKPLOY_DOCKER_IMAGE: pinnedWebImage },
        script: "scripts/ci/dokploy-deploy.sh",
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(2);
    expect(result.calls[0]?.path).toBe("/api/application.update");
    expect(result.calls[0]?.body).toBe(
      JSON.stringify({
        applicationId: "web-app",
        dockerImage: pinnedWebImage,
      })
    );
    expect(result.calls[1]?.path).toBe("/api/application.deploy");
  });

  test("dokploy-deploy refuses unpinned :latest image references", async () => {
    const result = await runDeployment([], {
      env: { DOKPLOY_DOCKER_IMAGE: "ghcr.io/asocialmedia/asm-web:latest" },
      script: "scripts/ci/dokploy-deploy.sh",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("Refusing unpinned");
    expect(result.calls).toHaveLength(0);
  });

  test("regional protocols deploy updates a digest-pinned app and refuses mutable tags", async () => {
    const result = await runDeployment(
      [
        {
          body: { ...protocolsApplication, dockerImage: pinnedProtocolsImage },
          status: 200,
        },
        { body: {}, status: 200 },
        { body: {}, status: 200 },
      ],
      {
        ...regionalOptions,
        env: {
          ...regionalOptions.env,
          DOKPLOY_DOCKER_IMAGE: pinnedProtocolsImage,
        },
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls.map((request) => request.path)).toEqual([
      "/us-east/api/application.one?applicationId=us-east-protocols",
      "/us-east/api/application.update",
      "/us-east/api/application.deploy",
    ]);

    const rejected = await runDeployment([], {
      ...regionalOptions,
      env: {
        ...regionalOptions.env,
        DOKPLOY_DOCKER_IMAGE: "ghcr.io/asocialmedia/asm-protocols:latest",
      },
    });
    expect(rejected.exitCode).not.toBe(0);
    expect(rejected.calls).toHaveLength(0);
  });

  test("classifier deploy accepts an already-pinned image and updates to a new digest", async () => {
    const result = await runDeployment(
      [
        {
          body: {
            applicationId: "classifier-app",
            dockerImage: pinnedClassifierImage,
            sourceType: "docker",
          },
          status: 200,
        },
        { body: {}, status: 200 },
        { body: {}, status: 200 },
      ],
      {
        env: {
          DOKPLOY_APP_ID: "classifier-app",
          DOKPLOY_DOCKER_IMAGE: pinnedClassifierImage,
        },
        script: "scripts/ci/deploy-classifier.sh",
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls[1]?.path).toBe("/api/application.update");
    expect(result.calls[2]?.path).toBe("/api/application.deploy");
  });

  test("CI workflow passes immutable image digests to every Dokploy deploy step", async () => {
    const workflow = await Bun.file(
      path.join(repositoryRoot, ".github/workflows/ci.yml")
    ).text();
    const matrixDigestRef =
      "DOKPLOY_DOCKER_IMAGE: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ matrix.image }}@${{ steps.build_image.outputs.digest }}";
    expect(workflow.split(matrixDigestRef).length - 1).toBe(6);
    const workerDigestRef =
      "DOKPLOY_DOCKER_IMAGE: ghcr.io/${{ github.repository_owner }}/asm-${{ matrix.service }}@${{ steps.publish.outputs.digest }}";
    for (const host of ["BETA", "ALPHA", "DELTA", "TEMP"]) {
      const step = workflow
        .split(`- name: Deploy pinned worker on ${host}`)[1]
        ?.split("\n      - name:")[0];
      expect(step).toContain(workerDigestRef);
    }
    expect(workflow).toContain(
      "DOKPLOY_DOCKER_IMAGE: ${{ env.REGISTRY }}/${{ github.repository_owner }}/asm-prisma-sync@${{ steps.build_image.outputs.digest }}"
    );
  });

  test("regional preflight stays read-only even when DOKPLOY_DOCKER_IMAGE is provided", async () => {
    const result = await runDeployment(
      [{ body: protocolsApplication, status: 200 }],
      {
        ...regionalOptions,
        checkOnly: true,
        env: {
          ...regionalOptions.env,
          DOKPLOY_DOCKER_IMAGE: pinnedProtocolsImage,
        },
      }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]?.method).toBe("GET");
    expect(result.calls[0]?.path).toBe(
      "/us-east/api/application.one?applicationId=us-east-protocols"
    );
  });

  test("resolve-ghcr-digest resolves a published tag to an immutable digest", async () => {
    const certificate = path.join(fixtureDirectory, "cert.pem");
    const outputFile = path.join(fixtureDirectory, "ghcr-output");
    const expectedDigest = `sha256:${sampleDigest}`;
    const requests: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      tls: {
        cert: Bun.file(certificate),
        key: Bun.file(path.join(fixtureDirectory, "key.pem")),
      },
      fetch(request) {
        const url = new URL(request.url);
        requests.push(`${request.method} ${url.pathname}${url.search}`);
        if (url.pathname === "/token") {
          return Response.json({ token: "registry-pull-token" });
        }
        if (
          url.pathname === "/v2/asocialmedia/asm-protocols/manifests/latest" &&
          request.headers.get("authorization") === "Bearer registry-pull-token"
        ) {
          return new Response(null, {
            headers: { "docker-content-digest": expectedDigest },
            status: 200,
          });
        }
        return new Response(null, { status: 404 });
      },
    });
    try {
      const child = Bun.spawn(
        [
          await bashCommand(),
          "scripts/ci/resolve-ghcr-digest.sh",
          "asocialmedia/asm-protocols",
          "latest",
        ],
        {
          cwd: repositoryRoot,
          env: {
            ...process.env,
            CURL_CA_BUNDLE: certificate,
            GHCR_ORIGIN: server.url.origin,
            GITHUB_OUTPUT: outputFile,
          },
          stderr: "pipe",
          stdout: "pipe",
        }
      );
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      expect(stdout.trim()).toBe(pinnedProtocolsImage);
      expect(requests).toEqual([
        "GET /token?scope=repository:asocialmedia/asm-protocols:pull",
        "HEAD /v2/asocialmedia/asm-protocols/manifests/latest",
      ]);
      const outputs = await Bun.file(outputFile).text();
      expect(outputs).toContain(`digest=${expectedDigest}\n`);
      expect(outputs).toContain(`docker_image=${pinnedProtocolsImage}\n`);
    } finally {
      await server.stop(true);
    }
  });

  test("manual regional workflow resolves the latest digest and keeps --check read-only", async () => {
    const workflow = await Bun.file(
      path.join(repositoryRoot, ".github/workflows/deploy-protocols.yml")
    ).text();
    expect(workflow).toContain(
      'bash scripts/ci/resolve-ghcr-digest.sh "${{ github.repository_owner }}/asm-protocols" latest'
    );
    expect(workflow).toContain(
      "DOKPLOY_DOCKER_IMAGE: ${{ needs.resolve.outputs.docker_image }}"
    );
    expect(workflow).toContain(
      "bash scripts/ci/deploy-protocols-region.sh --check"
    );
  });
});

describe("private scheduler router", () => {
  const script = "scripts/ci/start-ranking-router.sh";
  const router = {
    applicationId: "web-app",
    applicationStatus: "idle",
    appName: "asm-scheduler-router-beta-abc123",
    dockerImage: `docker.io/library/haproxy@sha256:${"a".repeat(64)}`,
    sourceType: "docker",
    domains: [],
    ports: [],
  };
  test("starts an idle pinned router without updating its image", async () => {
    const result = await runDeployment(
      [
        { body: router, status: 200 },
        { body: {}, status: 200 },
      ],
      { script }
    );
    expect(result.exitCode).toBe(0);
    expect(result.calls.map((call) => call.method)).toEqual(["GET", "POST"]);
    expect(result.calls[1]?.path).toBe("/api/application.deploy");
  });
  test.each([
    [{ applicationStatus: "done" }, 0],
    [{ sourceType: "github" }, 1],
    [{ dockerImage: "docker.io/library/haproxy:latest" }, 1],
    [{ domains: [{ host: "public.example" }] }, 1],
    [{ ports: [{ publishedPort: 3016 }] }, 1],
    [{ appName: "asm-web-abc123" }, 1],
  ] as const)(
    "validates the target and avoids restarting live routes %j",
    async (patch, expected) => {
      const result = await runDeployment(
        [{ body: { ...router, ...patch }, status: 200 }],
        { script }
      );
      expect(result.calls).toHaveLength(1);
      expect(result.exitCode).toBe(expected);
    }
  );
});
