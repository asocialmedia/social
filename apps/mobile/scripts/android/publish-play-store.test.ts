import { expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";

import {
  buildJwtAssertion,
  findReleaseAab,
  formatPlayReleaseNotes,
  isPlayReleaseTitle,
  parseServiceAccount,
  publishToPlayStore,
} from "./publish-play-store";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const testCredentials = {
  clientEmail: "play-publisher@example.iam.gserviceaccount.com",
  privateKey: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
};

test("detects [RELEASE] marker in PR titles case-insensitively", () => {
  expect(isPlayReleaseTitle("fix(mobile): scroll jitter [RELEASE]")).toBe(true);
  expect(isPlayReleaseTitle("[release] Android crash fix")).toBe(true);
  expect(isPlayReleaseTitle("fix(mobile): scroll jitter")).toBe(false);
  expect(isPlayReleaseTitle(undefined)).toBe(false);
});

test("formats release notes cleanly and enforces Play's 500-char limit", () => {
  expect(
    formatPlayReleaseNotes({
      prTitle: "[RELEASE] Fix chat keyboard overlap on Android",
    })
  ).toBe("Fix chat keyboard overlap on Android");
  expect(formatPlayReleaseNotes({ prTitle: "[RELEASE]" })).toBe(
    "Bug fixes and improvements."
  );
  const longTitle = `[RELEASE] ${"a".repeat(600)}`;
  const notes = formatPlayReleaseNotes({ prTitle: longTitle });
  expect(notes.length).toBeLessThanOrEqual(500);
  expect(notes.endsWith("…")).toBe(true);
});

test("selects a single .aab file and rejects missing or ambiguous outputs", () => {
  expect(
    findReleaseAab([
      "asocialmedia-v0.6.42-arm64-v8a.apk",
      "asocialmedia-v0.6.42.aab",
      "asocialmedia-v0.6.42.aab.sha256",
    ])
  ).toBe("asocialmedia-v0.6.42.aab");
  expect(() => findReleaseAab(["app.apk"])).toThrow("No .aab file");
  expect(() => findReleaseAab(["a.aab", "b.aab"])).toThrow("multiple");
});

test("parses service account JSON without leaking private keys on errors", () => {
  const parsed = parseServiceAccount(
    JSON.stringify({
      client_email: testCredentials.clientEmail,
      private_key: testCredentials.privateKey,
    })
  );
  expect(parsed.clientEmail).toBe(testCredentials.clientEmail);
  expect(() => parseServiceAccount("")).toThrow("PLAY_SERVICE_ACCOUNT_JSON");
  expect(() => parseServiceAccount("not-json-secret")).toThrow(
    "not valid JSON"
  );
  expect(() =>
    parseServiceAccount(JSON.stringify({ private_key: "secret-key-value" }))
  ).toThrow("client_email and private_key");
});

test("signs a valid RS256 JWT assertion for Google OAuth", () => {
  const jwt = buildJwtAssertion({
    ...testCredentials,
    nowSeconds: 1_700_000_000,
  });
  const parts = jwt.split(".");
  expect(parts).toHaveLength(3);
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  expect(verifier.verify(publicKey, parts[2], "base64url")).toBe(true);
  const payload = JSON.parse(
    Buffer.from(parts[1], "base64url").toString("utf-8")
  ) as { aud: string; exp: number; iat: number; iss: string; scope: string };
  expect(payload.iss).toBe(testCredentials.clientEmail);
  expect(payload.aud).toBe("https://oauth2.googleapis.com/token");
  expect(payload.exp - payload.iat).toBe(3600);
  expect(payload.scope).toBe(
    "https://www.googleapis.com/auth/androidpublisher"
  );
});

test("publishes bundle to alpha track and commits the edit", async () => {
  const calls: { body?: string; method: string; url: string }[] = [];
  const fakeFetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ body, method, url });
    if (url.endsWith("/token")) {
      return Response.json({ access_token: "test-access-token" });
    }
    if (url.endsWith("/edits") && method === "POST") {
      return Response.json({ id: "edit-123" });
    }
    if (url.includes("/bundles?uploadType=media")) {
      return Response.json({ versionCode: 1_000_420 });
    }
    if (url.includes("/tracks/alpha") && method === "PUT") {
      return Response.json({ track: "alpha" });
    }
    if (url.endsWith("/edits/edit-123:commit")) {
      return Response.json({ id: "edit-123" });
    }
    return new Response("unexpected request", { status: 500 });
  };

  const result = await publishToPlayStore({
    aabBytes: new Uint8Array([1, 2, 3]),
    credentials: testCredentials,
    fetchImpl: fakeFetch,
    packageName: "cc.asocialmedia.mobile",
    releaseName: "0.6.42",
    releaseNotes: "Fix chat keyboard overlap",
    track: "alpha",
  });

  expect(result).toEqual({
    editId: "edit-123",
    track: "alpha",
    versionCode: "1000420",
  });
  expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    "POST https://oauth2.googleapis.com/token",
    "POST https://androidpublisher.googleapis.com/androidpublisher/v3/applications/cc.asocialmedia.mobile/edits",
    "POST https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/cc.asocialmedia.mobile/edits/edit-123/bundles?uploadType=media",
    "PUT https://androidpublisher.googleapis.com/androidpublisher/v3/applications/cc.asocialmedia.mobile/edits/edit-123/tracks/alpha",
    "POST https://androidpublisher.googleapis.com/androidpublisher/v3/applications/cc.asocialmedia.mobile/edits/edit-123:commit",
  ]);
  const trackPayload = JSON.parse(calls[3].body ?? "{}") as {
    releases: {
      name: string;
      releaseNotes: { language: string; text: string }[];
      status: string;
      versionCodes: string[];
    }[];
    track: string;
  };
  expect(trackPayload.track).toBe("alpha");
  expect(trackPayload.releases).toEqual([
    {
      name: "0.6.42 (1000420)",
      releaseNotes: [{ language: "en-US", text: "Fix chat keyboard overlap" }],
      status: "completed",
      versionCodes: ["1000420"],
    },
  ]);
});

test("deletes the uncommitted edit when bundle upload fails", async () => {
  const methods: string[] = [];
  const fakeFetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    methods.push(`${method} ${url}`);
    if (url.endsWith("/token")) {
      return Promise.resolve(
        Response.json({ access_token: "test-access-token" })
      );
    }
    if (url.endsWith("/edits") && method === "POST") {
      return Promise.resolve(Response.json({ id: "edit-999" }));
    }
    if (url.includes("/bundles?uploadType=media")) {
      return Promise.resolve(
        new Response("versionCode too low", { status: 403 })
      );
    }
    if (url.endsWith("/edits/edit-999") && method === "DELETE") {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(new Response("unexpected", { status: 500 }));
  };

  await expect(
    publishToPlayStore({
      aabBytes: new Uint8Array([1, 2, 3]),
      credentials: testCredentials,
      fetchImpl: fakeFetch,
      packageName: "cc.asocialmedia.mobile",
      releaseNotes: "Should abort",
      track: "alpha",
    })
  ).rejects.toThrow("bundle upload (403)");
  expect(methods.at(-1)).toBe(
    "DELETE https://androidpublisher.googleapis.com/androidpublisher/v3/applications/cc.asocialmedia.mobile/edits/edit-999"
  );
});
