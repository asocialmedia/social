import { Context, createC2pa, Reader } from "@contentauth/c2pa-web/inline";

export type Verdict =
  | {
      status:
        | "unsigned"
        | "untrusted"
        | "invalid"
        | "unsupported"
        | "error"
        | "oversize";
    }
  | {
      status: "verified";
      mediaId: string;
      username: string | null;
      ai: boolean;
      date: string | null;
    };

export async function verifyMedia(
  file: File,
  root: string,
  signal: AbortSignal
): Promise<Verdict> {
  if (file.size > 1024 ** 3) {
    return { status: "oversize" };
  }
  if (!file.size) {
    return { status: "unsupported" };
  }
  const sdk = await createC2pa();
  const stop = () => sdk.dispose();
  if (signal.aborted) {
    stop();
    throw new DOMException("Cancelled", "AbortError");
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    const context = new Context({
      trust: { trustAnchors: root },
      verify: {
        verifyTrust: true,
        verifyAfterReading: true,
        remoteManifestFetch: false,
        ocspFetch: false,
      },
    });
    const reader = await Reader.fromBlob(
      sdk,
      file.type || undefined,
      file,
      context
    );
    if (!reader) {
      return { status: "unsigned" };
    }
    const store = await reader.manifestStore();
    const checks = store.validation_results?.activeManifest;
    if (store.validation_state === "Invalid") {
      return { status: "invalid" };
    }
    if (store.validation_state !== "Trusted" || !checks) {
      return { status: "untrusted" };
    }
    const passed = new Set(checks.success.map((check) => check.code));
    if (
      checks.failure.length ||
      !passed.has("signingCredential.trusted") ||
      !passed.has("claimSignature.validated") ||
      !(
        passed.has("assertion.dataHash.match") ||
        passed.has("assertion.bmffHash.match") ||
        passed.has("assertion.boxesHash.match")
      )
    ) {
      return { status: "invalid" };
    }
    const manifest = await reader.activeManifest();
    const assertions = manifest.assertions?.filter(
      (item) => item.label === "cc.asocialmedia.provenance"
    );
    const data: unknown = assertions?.length === 1 ? assertions[0]?.data : null;
    if (
      !data ||
      typeof data !== "object" ||
      !("platform" in data) ||
      data.platform !== "asocialmedia.cc" ||
      !("mediaId" in data) ||
      typeof data.mediaId !== "string" ||
      !/^[\w-]{1,128}$/u.test(data.mediaId)
    ) {
      return { status: "untrusted" };
    }
    const created = "stampedAt" in data ? data.stampedAt : null;
    const date = created ?? ("flaggedAt" in data ? data.flaggedAt : null);
    return {
      status: "verified",
      mediaId: data.mediaId,
      username:
        "uploaderUsername" in data &&
        typeof data.uploaderUsername === "string" &&
        /^[\w.-]{1,64}$/u.test(data.uploaderUsername)
          ? data.uploaderUsername
          : null,
      ai: "aiGenerated" in data && data.aiGenerated === true,
      date:
        typeof date === "string" && Number.isFinite(Date.parse(date))
          ? date
          : null,
    };
  } finally {
    signal.removeEventListener("abort", stop);
    if (!signal.aborted) {
      stop();
    }
  }
}
