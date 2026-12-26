import { spyOn } from "bun:test";

import { keys, workerEnv } from "../runtime/env";
import * as storage from "../storage/s3";

export async function withStorageRequests<T>(
  beforeRequest: (request: Request, headers: Headers) => Promise<void>,
  run: () => Promise<T>
): Promise<T> {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error("Run storage tests with bun run test --integration.");
  }
  const upstream = new URL(keys.ASMOB_ENDPOINT);
  const server = Bun.serve({
    async fetch(request) {
      const url = new URL(request.url);
      const headers = new Headers(request.headers);
      await beforeRequest(request, headers);
      return fetch(new URL(url.pathname + url.search, upstream), {
        body: request.body,
        headers,
        method: request.method,
        redirect: "manual",
      });
    },
    hostname: "127.0.0.1",
    port: 0,
  });
  const client = new Bun.S3Client({
    accessKeyId: keys.ASMOB_ROOT_USER,
    bucket: workerEnv.ASMOB_BUCKET,
    endpoint: server.url.origin,
    region: keys.ASMOB_REGION,
    secretAccessKey: keys.ASMOB_ROOT_PASSWORD,
  });
  const getClient = spyOn(storage, "getS3").mockReturnValue(client);
  try {
    return await run();
  } finally {
    getClient.mockRestore();
    await server.stop(true);
  }
}
