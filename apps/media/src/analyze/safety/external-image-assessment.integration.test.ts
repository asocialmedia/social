import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  jest,
  mock,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { getRedisClient, redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error(
    "Run external image assessment tests with bun run test --integration."
  );
}

const imageBytes = `image bytes ${crypto.randomUUID()}`;
const digest = createHash("sha256").update(imageBytes).digest("hex");
const cacheKey = `external:swiftformer:v1:54f4560bd9c5ee92d45dc30418a8f8680e80de6d:${digest}`;
const claimKey = `${cacheKey}:lock`;
const environment = {
  CLASSIFIER_API_TOKEN: "configured",
  CLASSIFIER_URL: "https://classifier.test",
  EXTERNAL_CLEF_ENABLED: true,
};
let localCalls = 0;
let contextualCalls = 0;
let localUnavailable = false;
let contextualUnavailable = false;
let inferenceGate: Promise<undefined> | null = null;
let inferenceStarted: (() => void) | null = null;
const result = {
  label: "SFW" as "SFW" | "NSFW" | "NSFL",
  model: {
    revision: "54f4560bd9c5ee92d45dc30418a8f8680e80de6d" as const,
    sha256:
      "8c28c49d9075f3ad15ebdc2961f02d5b3f99be944815b848b49c9f0e6f3fb689" as const,
  },
  probabilities: { NSFL: 0.02, NSFW: 0.05, SFW: 0.93 },
  timing: { decodeMs: 1, inferenceMs: 2, queuedMs: 0, totalMs: 3 },
};
mock.module("../../runtime/env", () => ({ workerEnv: environment }));
mock.module("../classification/swiftformer", () => ({
  evaluateSwiftformer: async () => {
    localCalls += 1;
    inferenceStarted?.();
    if (inferenceGate) {
      await inferenceGate;
    }
    if (localUnavailable) {
      throw new Error("overloaded");
    }
    return structuredClone(result);
  },
  parseSwiftformerResult: (input: unknown) => {
    if (!input || typeof input !== "object" || !("model" in input)) {
      throw new Error("invalid");
    }
    return input as typeof result;
  },
}));
mock.module("../classification/clef", () => ({
  evaluateClef: () => {
    contextualCalls += 1;
    if (contextualUnavailable) {
      return Promise.reject(new Error("free allowance exhausted"));
    }
    return Promise.resolve({
      probabilities: {
        explicit: 0.01,
        graphic_violence: 0.01,
        sexualized: 0.01,
      },
    });
  },
}));
const { assessExternalImages, swiftformerVisualVerdict } =
  await import("./external-image-assessment");
let directory = "";
let image = "";
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "asm-external-policy-"));
  image = path.join(directory, "image.jpg");
  await writeFile(image, imageBytes);
});
afterAll(async () => {
  redis.disconnect();
  await rm(directory, { force: true, recursive: true });
});
afterEach(() => {
  jest.useRealTimers();
});
beforeEach(async () => {
  environment.EXTERNAL_CLEF_ENABLED = true;
  inferenceGate = null;
  inferenceStarted = null;
  await redis.del(cacheKey, claimKey);
  localCalls = 0;
  contextualCalls = 0;
  localUnavailable = false;
  contextualUnavailable = false;
  environment.CLASSIFIER_URL = "https://classifier.test";
  result.label = "SFW";
  result.probabilities = { NSFL: 0.02, NSFW: 0.05, SFW: 0.93 };
});

test("a competing replica's Redis claim defers inference and cannot be overwritten or released", async () => {
  await redis.set(claimKey, "another-owner", "PX", 30_000, "NX");
  await expect(assessExternalImages([image], "post")).rejects.toMatchObject({
    name: "ClassifierDeferredError",
  });
  expect(await redis.get(claimKey)).toBe("another-owner");
  expect(localCalls).toBe(0);
  expect(contextualCalls).toBe(0);
});

test("a Redis error during the post-claim cache read defers the assessment and releases the claim", async () => {
  const connection = getRedisClient();
  const read = connection.get.bind(connection);
  const recheck = spyOn(connection, "get").mockImplementation(async (key) => {
    if (key === cacheKey && (await read(claimKey))) {
      await redis.hset(cacheKey, "malformed", "wrong type");
    }
    return read(key);
  });
  try {
    await expect(assessExternalImages([image], "post")).rejects.toMatchObject({
      name: "ClassifierDeferredError",
    });
    expect(await redis.type(cacheKey)).toBe("hash");
    expect(await read(claimKey)).toBeNull();
    expect(localCalls).toBe(0);
  } finally {
    recheck.mockRestore();
  }
});

test("an ACL rejection writing the verdict defers instead of consuming job attempts", async () => {
  const started = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  inferenceGate = gate.promise;
  inferenceStarted = () => started.resolve();
  const outcome = (async () => {
    try {
      return await assessExternalImages([image], "post");
    } catch (error) {
      return error;
    }
  })();
  try {
    await started.promise;
    await redis.acl("SETUSER", "default", "-set");
    gate.resolve();
    expect(await outcome).toMatchObject({ name: "ClassifierDeferredError" });
    expect(await redis.get(cacheKey)).toBeNull();
    expect(await redis.get(claimKey)).toBeNull();
  } finally {
    gate.resolve();
    await redis.acl("SETUSER", "default", "+set");
  }
});

test("a long assessment renews the real Redis claim until publishing its verdict", async () => {
  jest.useFakeTimers();
  const started = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  inferenceGate = gate.promise;
  inferenceStarted = () => started.resolve();
  const assessment = assessExternalImages([image], "post");
  try {
    await started.promise;
    const owner = await redis.get(claimKey);
    expect(owner).not.toBeNull();
    expect(await redis.pttl(claimKey)).toBeGreaterThan(25_000);
    await redis.pexpire(claimKey, 5000);
    jest.advanceTimersByTime(10_000);
    expect(await redis.pttl(claimKey)).toBeGreaterThan(25_000);
    expect(await redis.get(claimKey)).toBe(owner);
  } finally {
    gate.resolve();
  }
  expect(await assessment).toBe("safe");
  expect(await redis.get(claimKey)).toBeNull();
  expect(await redis.get(cacheKey)).not.toBeNull();
});

test("clear local scores use a content cache shared across file paths without spending contextual allowance", async () => {
  contextualUnavailable = true;
  expect(await assessExternalImages([image], "post")).toBe("safe");
  const copy = path.join(directory, "copy.jpg");
  await writeFile(copy, imageBytes);
  expect(await assessExternalImages([copy], "different post")).toBe("safe");
  expect(localCalls).toBe(1);
  expect(contextualCalls).toBe(0);
});

test("concurrent identical images share one local inference", async () => {
  environment.EXTERNAL_CLEF_ENABLED = false;
  expect(
    await Promise.all([
      assessExternalImages([image], "one"),
      assessExternalImages([image], "two"),
      assessExternalImages([image], "three"),
    ])
  ).toEqual(["safe", "safe", "safe"]);
  expect(localCalls).toBe(1);
  expect(contextualCalls).toBe(0);
});

test("local-only ambiguity stays uncertain and missing local configuration never spends remotely", async () => {
  environment.EXTERNAL_CLEF_ENABLED = false;
  result.probabilities = { NSFL: 0.03, NSFW: 0.08, SFW: 0.89 };
  expect(await assessExternalImages([image], "post")).toBe("uncertain");
  environment.CLASSIFIER_URL = "";
  expect(await assessExternalImages([image], "post")).toBe("uncertain");
  expect(contextualCalls).toBe(0);
});

test("ambiguous scores need contextual assessment and its failure never approves content", async () => {
  result.probabilities = { NSFL: 0.03, NSFW: 0.08, SFW: 0.89 };
  expect(await assessExternalImages([image], "post")).toBe("safe");
  expect(contextualCalls).toBe(1);
  contextualUnavailable = true;
  await expect(assessExternalImages([image], "post")).rejects.toThrow(
    "allowance exhausted"
  );
});

test("explicit and gore-risk scores stay withheld and local endpoint failures never become safe", async () => {
  result.label = "NSFW";
  result.probabilities = { NSFL: 0.02, NSFW: 0.91, SFW: 0.07 };
  expect(await assessExternalImages([image], "post")).toBe("explicit");
  expect(
    swiftformerVisualVerdict({
      ...result,
      label: "SFW",
      probabilities: { NSFL: 0.11, NSFW: 0.01, SFW: 0.88 },
    })
  ).toBe("explicit");
  expect(contextualCalls).toBe(0);
  await redis.del(cacheKey, claimKey);
  localUnavailable = true;
  await expect(assessExternalImages([image], "post")).rejects.toThrow(
    "overloaded"
  );
  expect(contextualCalls).toBe(0);
});

test("absent local configuration retains contextual policy; an empty image set cannot pass", async () => {
  environment.CLASSIFIER_URL = "";
  expect(await assessExternalImages([image], "post")).toBe("safe");
  expect(localCalls).toBe(0);
  expect(contextualCalls).toBe(1);
  await expect(assessExternalImages([], "post")).rejects.toThrow(
    "requires an image"
  );
});
