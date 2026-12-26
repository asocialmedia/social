import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const versions = new Map<string, string>();
for (const service of ["classifier", "recsys", "scheduler"]) {
  const manifest = Bun.TOML.parse(
    readFileSync(`services/${service}/Cargo.toml`, "utf-8")
  ) as { package: { version: string } };
  versions.set(service, manifest.package.version);
}
const observed = new Set<string>();
const rejected: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const signal = new URL(request.url).pathname.split("/").at(-1);
    const stream = request.headers.get("stream-name") ?? "";
    const body = Buffer.from(await request.arrayBuffer());
    const version = versions.get(stream.split("_")[1] ?? "");
    if (
      !version ||
      !body.includes("service.version") ||
      !body.includes(version) ||
      !signal ||
      !["logs", "traces", "metrics"].includes(signal) ||
      request.headers.get("content-type") !== "application/x-protobuf" ||
      request.headers.get("authorization") !==
        `Basic ${Buffer.from("test:fixture").toString("base64")}` ||
      !body.includes("service.name") ||
      (signal === "logs" &&
        (!body.includes("worker_instance") || !body.includes("ranked"))) ||
      body.includes("private:") ||
      body.includes("Bearer ")
    ) {
      rejected.push(stream);
      return new Response(null, { status: 400 });
    }
    observed.add(stream);
    return new Response(new Uint8Array(), {
      headers: { "content-type": "application/x-protobuf" },
    });
  },
});
try {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("OTEL_") &&
        !key.startsWith("OPENOBSERVE_") &&
        !key.startsWith("ZO_")
    )
  );
  const child = Bun.spawn(["bash", "services/bench/smoke.sh"], {
    stdout: "inherit",
    stderr: "inherit",
    env: {
      ...env,
      ASM_SMOKE_OTEL: "1",
      OTEL_EXPORTER_OTLP_ENDPOINT: server.url.origin,
      OTEL_TRACES_SAMPLER: "always_on",
      OPENOBSERVE_USER: "test",
      OPENOBSERVE_PASSWORD: "fixture",
      OPENOBSERVE_ORG: "test",
    },
  });
  assert.equal(await child.exited, 0);
  assert.deepEqual(rejected, []);
  for (const service of ["classifier", "recsys", "scheduler"]) {
    for (const signal of ["logs", "metrics", "traces"]) {
      assert.ok(
        observed.has(`asm_${service}_${signal}`),
        `Missing ${service} ${signal} export`
      );
    }
  }
  console.log("Verified OTLP logs, metrics and traces from all three services");
} finally {
  server.stop(true);
}
