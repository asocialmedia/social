// Uploads a signed Android App Bundle (.aab) to Google Play using the
// Android Publisher v3 REST API with zero third-party dependencies or actions.
//
// Required environment variables:
//   PLAY_SERVICE_ACCOUNT_JSON  JSON contents of the Google Cloud service account key
//   PLAY_PACKAGE_NAME          Android applicationId (defaults to cc.asocialmedia.mobile)
//   PLAY_TRACK                 Play Console track name (defaults to alpha)
//
// Optional environment variables:
//   PLAY_ARTIFACT_DIR          Directory containing the built .aab (defaults to build-artifacts)
//   PLAY_RELEASE_NOTES_SOURCE  PR title or summary for en-US release notes
//   PLAY_RELEASE_STATUS        completed (default) or draft
import { createSign } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const UPLOAD_BASE =
  "https://androidpublisher.googleapis.com/upload/androidpublisher/v3";
const PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const MAX_RELEASE_NOTES_LENGTH = 500;
const RELEASE_MARKER = /\[RELEASE\]/giu;

const repoRoot = path.resolve(
  fileURLToPath(new URL("../../../..", import.meta.url))
);

export interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Response | Promise<Response>;

export interface PublishPlayStoreOptions {
  aabBytes: Uint8Array;
  credentials: ServiceAccountCredentials;
  fetchImpl?: FetchLike;
  nowSeconds?: number;
  packageName: string;
  releaseLanguage?: string;
  releaseName?: string;
  releaseNotes: string;
  status?: "completed" | "draft";
  track: string;
}

export interface PublishPlayStoreResult {
  editId: string;
  track: string;
  versionCode: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

export function isPlayReleaseTitle(title: string | undefined): boolean {
  return typeof title === "string" && /\[RELEASE\]/iu.test(title);
}

export function formatPlayReleaseNotes({
  fallback = "Bug fixes and improvements.",
  prTitle,
}: {
  fallback?: string;
  prTitle?: string;
}): string {
  const cleaned = (prTitle ?? "")
    .replaceAll(RELEASE_MARKER, "")
    .replaceAll(/\s+/gu, " ")
    .trim();
  const base = cleaned || fallback.trim();
  if (base.length <= MAX_RELEASE_NOTES_LENGTH) {
    return base;
  }
  return `${base.slice(0, MAX_RELEASE_NOTES_LENGTH - 1).trimEnd()}…`;
}

export function findReleaseAab(files: readonly string[]): string {
  const matches = files.filter((file) => file.endsWith(".aab")).toSorted();
  if (matches.length === 0) {
    throw new Error("No .aab file found in the artifact directory.");
  }
  if (matches.length > 1) {
    throw new Error(
      `Expected a single .aab file, found multiple: ${matches.join(", ")}.`
    );
  }
  const [match] = matches;
  return match;
}

export function parseServiceAccount(raw: string): ServiceAccountCredentials {
  if (!raw.trim()) {
    throw new Error(
      "Missing PLAY_SERVICE_ACCOUNT_JSON secret. Add the Google Play service account JSON key to GitHub Actions secrets."
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("PLAY_SERVICE_ACCOUNT_JSON is not valid JSON.");
  }
  if (!isRecord(parsed)) {
    throw new Error("PLAY_SERVICE_ACCOUNT_JSON must be a JSON object.");
  }
  const clientEmail =
    typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
  const privateKey =
    typeof parsed.private_key === "string" ? parsed.private_key.trim() : "";
  if (!clientEmail || !privateKey) {
    throw new Error(
      "PLAY_SERVICE_ACCOUNT_JSON must include client_email and private_key."
    );
  }
  return { clientEmail, privateKey };
}

export function buildJwtAssertion({
  clientEmail,
  nowSeconds = Math.floor(Date.now() / 1000),
  privateKey,
}: ServiceAccountCredentials & { nowSeconds?: number }): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      aud: TOKEN_URL,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      iss: clientEmail,
      scope: PUBLISHER_SCOPE,
    })
  );
  const unsigned = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey, "base64url");
  return `${unsigned}.${signature}`;
}

async function readJsonResponse(
  response: Response,
  step: string
): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Google Play API failed during ${step} (${response.status}): ${text.slice(0, 500)}`
    );
  }
  if (!text) {
    return {};
  }
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) {
    throw new Error(`Unexpected non-object response during ${step}.`);
  }
  return parsed;
}

async function fetchAccessToken(
  credentials: ServiceAccountCredentials,
  fetchImpl: FetchLike,
  nowSeconds?: number
): Promise<string> {
  const assertion = buildJwtAssertion({ ...credentials, nowSeconds });
  const body = new URLSearchParams({
    assertion,
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
  });
  const response = await fetchImpl(TOKEN_URL, {
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
  const data = await readJsonResponse(response, "OAuth token exchange");
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("OAuth token response did not contain access_token.");
  }
  return data.access_token;
}

export async function publishToPlayStore({
  aabBytes,
  credentials,
  fetchImpl = fetch,
  nowSeconds,
  packageName,
  releaseLanguage = "en-US",
  releaseName,
  releaseNotes,
  status = "completed",
  track,
}: PublishPlayStoreOptions): Promise<PublishPlayStoreResult> {
  const token = await fetchAccessToken(credentials, fetchImpl, nowSeconds);
  const authHeader = { Authorization: `Bearer ${token}` };
  const encodedPkg = encodeURIComponent(packageName);
  const encodedTrack = encodeURIComponent(track);

  const editResponse = await fetchImpl(
    `${API_BASE}/applications/${encodedPkg}/edits`,
    {
      body: "{}",
      headers: { ...authHeader, "Content-Type": "application/json" },
      method: "POST",
    }
  );
  const edit = await readJsonResponse(editResponse, "edit creation");
  const editId = typeof edit.id === "string" ? edit.id : "";
  if (!editId) {
    throw new Error("Google Play edit creation did not return an edit id.");
  }

  const encodedEdit = encodeURIComponent(editId);
  try {
    const uploadResponse = await fetchImpl(
      `${UPLOAD_BASE}/applications/${encodedPkg}/edits/${encodedEdit}/bundles?uploadType=media`,
      {
        body: new Blob([Buffer.from(aabBytes)], {
          type: "application/octet-stream",
        }),
        headers: {
          ...authHeader,
          "Content-Type": "application/octet-stream",
        },
        method: "POST",
      }
    );
    const bundle = await readJsonResponse(uploadResponse, "bundle upload");
    const rawVersionCode = bundle.versionCode;
    const versionCode =
      typeof rawVersionCode === "number" || typeof rawVersionCode === "string"
        ? String(rawVersionCode)
        : "";
    if (!versionCode) {
      throw new Error("Bundle upload did not return a versionCode.");
    }

    const trackResponse = await fetchImpl(
      `${API_BASE}/applications/${encodedPkg}/edits/${encodedEdit}/tracks/${encodedTrack}`,
      {
        body: JSON.stringify({
          releases: [
            {
              name: releaseName
                ? `${releaseName} (${versionCode})`
                : versionCode,
              releaseNotes: [{ language: releaseLanguage, text: releaseNotes }],
              status,
              versionCodes: [versionCode],
            },
          ],
          track,
        }),
        headers: { ...authHeader, "Content-Type": "application/json" },
        method: "PUT",
      }
    );
    await readJsonResponse(trackResponse, `updating track "${track}"`);

    const commitResponse = await fetchImpl(
      `${API_BASE}/applications/${encodedPkg}/edits/${encodedEdit}:commit`,
      {
        headers: authHeader,
        method: "POST",
      }
    );
    await readJsonResponse(commitResponse, "edit commit");

    return { editId, track, versionCode };
  } catch (error) {
    // Discard the uncommitted edit so abandoned uploads do not linger in Play.
    try {
      await fetchImpl(
        `${API_BASE}/applications/${encodedPkg}/edits/${encodedEdit}`,
        {
          headers: authHeader,
          method: "DELETE",
        }
      );
    } catch {
      // Preserve the original upload/publish error when cleanup fails.
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const credentials = parseServiceAccount(
    process.env.PLAY_SERVICE_ACCOUNT_JSON ?? ""
  );
  const packageName =
    process.env.PLAY_PACKAGE_NAME?.trim() || "cc.asocialmedia.mobile";
  const track = process.env.PLAY_TRACK?.trim() || "alpha";
  const rawStatus = process.env.PLAY_RELEASE_STATUS?.trim() || "completed";
  if (rawStatus !== "completed" && rawStatus !== "draft") {
    throw new Error(
      `Invalid PLAY_RELEASE_STATUS "${rawStatus}"; expected completed or draft.`
    );
  }
  const artifactDir = path.resolve(
    repoRoot,
    process.env.PLAY_ARTIFACT_DIR?.trim() || "build-artifacts"
  );
  const aabFile = findReleaseAab(await readdir(artifactDir));
  const aabPath = path.join(artifactDir, aabFile);
  const aabBytes = new Uint8Array(await readFile(aabPath));

  const pkg = JSON.parse(
    await readFile(path.join(repoRoot, "apps/mobile/package.json"), "utf-8")
  ) as { version?: string };
  const releaseNotes = formatPlayReleaseNotes({
    prTitle: process.env.PLAY_RELEASE_NOTES_SOURCE,
  });

  console.log(
    `Uploading ${aabFile} to Google Play (${packageName}, track=${track}, status=${rawStatus})…`
  );
  const result = await publishToPlayStore({
    aabBytes,
    credentials,
    packageName,
    releaseName: pkg.version,
    releaseNotes,
    status: rawStatus,
    track,
  });
  console.log(
    `Published versionCode ${result.versionCode} to "${result.track}" (edit ${result.editId}).`
  );
}

if (import.meta.main) {
  await main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\nPlay Store publish failed: ${message}`);
    process.exitCode = 1;
  });
}
