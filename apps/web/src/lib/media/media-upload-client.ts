import {
  DEFAULT_LIMITS,
  withVideoEncoder,
  transferParts,
  uploadStatusDelay,
  maxBytesForType,
  maxStickerInputBytes,
  messageAttachmentMediaType,
} from "@asm/media";
import { preconnect } from "react-dom";

import {
  multipartPartBounds,
  multipartPartCount,
  MULTIPART_UPLOAD_PART_SIZE_BYTES,
  MULTIPART_UPLOAD_THRESHOLD_BYTES,
} from "./multipart-upload";

// Client-side direct-to-storage uploader: initiate -> presigned PUT (XHR for
// byte-level progress) -> finalize -> poll lifecycle status. Web servers never
// touch media bytes.

export type UploadStatus =
  | "UPLOADING"
  | "QUARANTINED"
  | "SCANNING"
  | "PROCESSING"
  | "READY"
  | "FAILED"
  | "REJECTED";

// User-facing pipeline phases surfaced in the composer progress UI. Derived
// from real poll statuses - never simulated.
export type UploadStage =
  | "compressing"
  | "uploading"
  | "queued"
  | "scanning"
  | "processing";

export interface CompletedUpload {
  mediaId: string;
  rejectedReason?: string | null;
  // QUEUED means the object is durably in quarantine and the server-side
  // scanner/processor now owns the remaining work.
  status: "QUEUED" | "READY" | "REJECTED";
}

export class MediaUploadError extends Error {
  override name = "MediaUploadError";
}

// Mirrors the zod cap enforced server-side by PATCH /api/media/[mediaId]/alt.
export const ALT_TEXT_MAX_LENGTH = 1000;

// Persists owner-authored alt text on an uploaded media row. Safe to call
// fire-and-forget: resolves false on any failure so callers keep their local
// state instead of throwing into the upload flow. An empty string clears the
// stored value (the route maps "" to null).
export async function patchAltText(
  mediaId: string,
  altText: string
): Promise<boolean> {
  try {
    const response = await fetch(`/api/media/${mediaId}/alt`, {
      body: JSON.stringify({ altText }),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Attaches (or clears with null) a custom cover image for a video (gust
// thumbnail). The server copies the image's published bytes into the video's
// key space; the thumbnail serving route prefers them over the generated
// poster.
export async function patchThumbnail(
  mediaId: string,
  thumbnailMediaId: string | null
): Promise<boolean> {
  try {
    const response = await fetch(`/api/media/${mediaId}/thumbnail`, {
      body: JSON.stringify({ thumbnailMediaId }),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    return response.ok;
  } catch {
    return false;
  }
}

const TERMINAL_POLL_STATUSES = new Set([
  "READY",
  "REJECTED",
  "DELETED",
  "FAILED",
]);

// Attaches (or clears with null) a gust sound on an already-created video
// row. The overlay normally rides along at upload initiate; this covers the
// sound-picked-after-video flow.
export async function patchAudioOverlay(
  mediaId: string,
  audioOverlayId: string | null
): Promise<boolean> {
  try {
    const response = await fetch(`/api/media/${mediaId}/audio-overlay`, {
      body: JSON.stringify({ audioOverlayId }),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    return response.ok;
  } catch {
    return false;
  }
}

// User-facing copy for pipeline rejection reasons. TOO_LARGE covers both the
// per-family byte caps and the antivirus scanner's INSTREAM limit, which the
// scan stage maps to the same RejectionReason.
export function rejectionCopy(reason?: string | null): string {
  switch (reason) {
    case "MALWARE": {
      return "Security scan found a threat in this file.";
    }
    case "MIME_MISMATCH": {
      return "The file's contents don't match its type.";
    }
    case "TOO_LARGE": {
      return "This file is too large to process.";
    }
    case "TOO_LONG": {
      return "This file is longer than allowed.";
    }
    case "CORRUPT": {
      return "The file appears to be corrupted.";
    }
    case "UNSUPPORTED_TYPE": {
      return "This file type isn't supported.";
    }
    case "POLICY": {
      return "This file violates the content policy.";
    }
    default: {
      return "This attachment was rejected.";
    }
  }
}

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

function categoryForMime(
  mime: string
): "AUDIO" | "DOCUMENT" | "IMAGE" | "VIDEO" | null {
  return messageAttachmentMediaType(mime);
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

// Shared XHR settlement plumbing: wires the abort listener, guards the
// pre-aborted case, and settles exactly once. Both single-PUT and multipart
// part uploads build on it and differ only in the resolved payload.
function createXhrSettlement<T>(
  xhr: XMLHttpRequest,
  signal: AbortSignal | undefined,
  resolve: (value: T) => void,
  reject: (reason: Error) => void
): {
  rejectUpload: (message: string) => void;
  resolveUpload: (value?: T) => void;
} {
  const abortUpload = () => xhr.abort();
  let settled = false;
  // A stalled PUT should release its worker even if the network never closes.
  const stalled = () => {
    rejectUpload("Storage upload stalled");
    xhr.abort();
  };
  let idle = setTimeout(stalled, 90_000);
  xhr.upload.addEventListener("progress", () => {
    if (!settled) {
      clearTimeout(idle);
      idle = setTimeout(stalled, 90_000);
    }
  });
  const rejectUpload = (message: string) => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(idle);
    signal?.removeEventListener("abort", abortUpload);
    reject(new MediaUploadError(message));
  };
  // Optional so the no-payload (void-style) call site reads as resolveUpload().
  const resolveUpload = (value?: T) => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(idle);
    signal?.removeEventListener("abort", abortUpload);
    resolve(value as T);
  };
  if (signal?.aborted) {
    rejectUpload("Upload aborted");
  } else {
    signal?.addEventListener("abort", abortUpload, { once: true });
  }
  return { rejectUpload, resolveUpload };
}

// XHR is the only browser API with upload progress events, so a Promise
// wrapper around it is required here.
// eslint-disable-next-line promise/avoid-new -- XHR needs a Promise wrapper
function putToPresignedUrl(
  uploadUrl: string,
  file: File,
  contentType: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal
): Promise<void> {
  // XHR is the only browser API with upload progress events; a Promise
  // wrapper around it is required.
  // eslint-disable-next-line promise/avoid-new -- XHR needs a Promise wrapper
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", contentType);
    const { rejectUpload, resolveUpload } = createXhrSettlement<undefined>(
      xhr,
      signal,
      resolve,
      reject
    );
    if (signal?.aborted) {
      return;
    }
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolveUpload();
      } else {
        rejectUpload(`Storage rejected the upload (${xhr.status})`);
      }
    });
    xhr.addEventListener("error", () => rejectUpload("Upload failed"));
    xhr.addEventListener("abort", () => rejectUpload("Upload aborted"));
    xhr.send(file);
  });
}

function uploadMultipartPart(
  uploadUrl: string,
  part: Blob,
  onProgress: (uploadedBytes: number) => void,
  signal?: AbortSignal
): Promise<string> {
  // XHR exposes both reliable upload progress and the ETag returned by S3.
  // The ETag is required by CompleteMultipartUpload, so fetch is not enough.
  // eslint-disable-next-line promise/avoid-new -- XHR needs a Promise wrapper
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    const { rejectUpload, resolveUpload } = createXhrSettlement<string>(
      xhr,
      signal,
      resolve,
      reject
    );
    if (signal?.aborted) {
      return;
    }
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded);
      }
    });
    xhr.addEventListener("load", () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        rejectUpload(`Storage rejected the upload (${xhr.status})`);
        return;
      }
      const eTag = xhr.getResponseHeader("ETag");
      if (!eTag) {
        rejectUpload("Storage did not return the upload part identifier");
        return;
      }
      onProgress(part.size);
      resolveUpload(eTag);
    });
    xhr.addEventListener("error", () => rejectUpload("Upload failed"));
    xhr.addEventListener("abort", () => rejectUpload("Upload aborted"));
    xhr.send(part);
  });
}

async function refreshPartUrl(
  mediaId: string,
  uploadId: string,
  partNumber: number,
  signal: AbortSignal
) {
  const partUrlResponse = await fetch("/api/upload/part", {
    body: JSON.stringify({
      mediaId,
      partNumber,
      uploadId,
    }),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal,
  });
  if (!partUrlResponse.ok) {
    throw new MediaUploadError(await parseErrorMessage(partUrlResponse));
  }
  const responseBody = (await partUrlResponse.json()) as {
    uploadUrl?: unknown;
  };
  if (typeof responseBody.uploadUrl !== "string" || !responseBody.uploadUrl) {
    throw new MediaUploadError("Storage part URL was not provided");
  }
  return responseBody.uploadUrl;
}

async function putMultipartToPresignedUrls(
  file: File,
  multipartUpload: { partSize: number; partUrls?: string[]; uploadId: string },
  mediaId: string,
  onProgress: (percent: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (multipartUpload.partSize !== MULTIPART_UPLOAD_PART_SIZE_BYTES) {
    throw new MediaUploadError("Unsupported multipart upload configuration");
  }
  const startedAt = Date.now();
  const partCount = multipartPartCount(file.size);
  const parts: ({ eTag: string; partNumber: number } | undefined)[] = [];
  const uploadedPartBytes = new Map<number, number>();
  const multipartAbortController = new AbortController();
  const abortMultipartUpload = () => multipartAbortController.abort();
  if (signal?.aborted) {
    abortMultipartUpload();
  }
  signal?.addEventListener("abort", abortMultipartUpload, { once: true });

  // Running total updated by per-part deltas: O(1) per progress event instead
  // of re-summing every part on every XHR callback.
  let totalUploadedBytes = 0;
  const reportPartProgress = (partNumber: number, uploadedBytes: number) => {
    const previous = uploadedPartBytes.get(partNumber) ?? 0;
    totalUploadedBytes += uploadedBytes - previous;
    uploadedPartBytes.set(partNumber, uploadedBytes);
    onProgress(Math.round((totalUploadedBytes / file.size) * 100));
  };

  const uploadPart = async (
    index: number,
    backoff: () => void
  ): Promise<void> => {
    const partNumber = index + 1;
    const bounds = multipartPartBounds(file.size, partNumber);
    if (!bounds) {
      throw new MediaUploadError("Unable to split upload into storage parts");
    }
    const initialUrl = multipartUpload.partUrls?.[partNumber - 1];
    // A transient part failure no longer fails the whole upload: each part
    // gets a bounded retry with backoff. Aborts propagate immediately.
    const MAX_PART_ATTEMPTS = 3;
    let eTag = "";
    for (let attempt = 1; attempt <= MAX_PART_ATTEMPTS; attempt += 1) {
      try {
        const url =
          attempt === 1 && initialUrl && Date.now() - startedAt < 12 * 60_000
            ? initialUrl
            : // oxlint-disable-next-line no-await-in-loop -- refresh an expired or failed part within its own retry
              await refreshPartUrl(
                mediaId,
                multipartUpload.uploadId,
                partNumber,
                multipartAbortController.signal
              );
        // oxlint-disable-next-line no-await-in-loop -- each retry needs a fresh URL
        eTag = await uploadMultipartPart(
          url,
          file.slice(bounds.start, bounds.end),
          (uploadedBytes) => reportPartProgress(partNumber, uploadedBytes),
          multipartAbortController.signal
        );
        break;
      } catch (partError) {
        if (
          attempt === MAX_PART_ATTEMPTS ||
          multipartAbortController.signal.aborted
        ) {
          throw partError;
        }
        backoff();
        reportPartProgress(partNumber, 0);
        // eslint-disable-next-line no-await-in-loop, no-promise-executor-return, promise/avoid-new -- transient storage retry
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
    parts[partNumber - 1] = { eTag, partNumber };
  };
  try {
    await transferParts(partCount, uploadPart);
  } catch (error) {
    // Stop sibling XHRs as soon as one part fails. The uncompleted multipart
    // session remains invisible and the storage lifecycle handles cleanup.
    abortMultipartUpload();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abortMultipartUpload);
  }
  const completedParts = parts.filter(
    (part): part is { eTag: string; partNumber: number } => Boolean(part)
  );
  if (completedParts.length !== partCount) {
    throw new MediaUploadError("One or more upload parts did not complete");
  }

  // The completion endpoint checks storage before replaying a lost response.
  const complete = async (attempt: number): Promise<void> => {
    const completeResponse = await fetch("/api/upload/complete", {
      body: JSON.stringify({
        mediaId,
        parts: completedParts,
        uploadId: multipartUpload.uploadId,
      }),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    }).catch(() => null);
    if (completeResponse?.ok) {
      return;
    }
    if (signal?.aborted) {
      throw new MediaUploadError("Upload aborted");
    }
    if (
      attempt === 3 ||
      (completeResponse &&
        completeResponse.status < 500 &&
        ![408, 429].includes(completeResponse.status))
    ) {
      throw new MediaUploadError(
        completeResponse
          ? await parseErrorMessage(completeResponse)
          : "Unable to complete upload"
      );
    }
    // oxlint-disable-next-line promise/avoid-new -- bounded backoff
    await new Promise<void>((resolve) => {
      setTimeout(resolve, attempt * 500);
    });
    return complete(attempt + 1);
  };
  await complete(1);
  onProgress(100);
}

/**
 * Computes SHA-256 digest of a File using Web Crypto API.
 * Returns null when Web Crypto is unavailable or file read fails.
 */
export async function computeFileSha256(file: File): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    return null;
  }
  try {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (const byte of bytes) {
      hex += byte.toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return null;
  }
}

function uploadStatusToStage(status: UploadStatus): UploadStage {
  if (status === "SCANNING") {
    return "scanning";
  }
  if (status === "PROCESSING") {
    return "processing";
  }
  return "queued";
}

export async function uploadMediaFile(
  file: File,
  options: {
    /** Media id of an AUDIO upload whose track replaces the video's own
     * audio during pipeline processing (gust "sound"). */
    audioOverlayId?: string | null;
    expectedViewerId?: string;
    standardVideo?: boolean;
    // Conversation a message attachment belongs to. Required when purpose is
    // "message" so the peer can fetch the bytes back.
    messageConversationId?: string | null;
    incognitoSessionId?: string;
    viewOnce?: boolean;
    purpose?:
      | "avatar"
      | "banner"
      | "comment"
      | "message"
      | "post"
      | "sticker"
      | "wallpaper";
    // Natural image dimensions captured client-side; stored so receivers can
    // reserve the bubble box before the bytes arrive.
    width?: number | null;
    height?: number | null;
    signal?: AbortSignal;
    onProgress?: (percent: number) => void;
    onStage?: (stage: UploadStage) => void;
    // Reports the server-assigned media id as soon as initiate/dedup returns,
    // before the bytes are even uploaded. `owned` is true only when this call
    // actually uploaded fresh bytes; a dedup hit points at a row that may
    // already back another (possibly sent) message, so callers must not discard
    // it. Lets staging UIs discard a row if the user removes the attachment.
    onMediaId?: (mediaId: string, meta: { owned: boolean }) => void;
    // Post attachments can become publishable after finalization: storage
    // bytes are immutable in quarantine and serving remains blocked until
    // the pipeline marks them READY. Other callers retain the old wait.
    waitForProcessing?: boolean;
  } = {}
): Promise<CompletedUpload> {
  const report =
    options.onProgress ??
    (() => {
      // No action is required here.
    });
  const reportStage =
    options.onStage ??
    (() => {
      // No action is required here.
    });
  const shouldWaitForProcessing = options.waitForProcessing ?? true;
  const contentType = file.type || "application/octet-stream";
  if (
    options.viewOnce &&
    !["image/jpeg", "image/png", "image/webp", "image/avif"].includes(
      contentType.toLowerCase()
    )
  ) {
    throw new MediaUploadError(
      "View-once attachments must be JPEG, PNG, WebP, or AVIF photos"
    );
  }
  const category = categoryForMime(contentType);
  if (!category) {
    throw new MediaUploadError(`Unsupported file type: ${contentType}`);
  }
  const maxBytes =
    options.purpose === "sticker"
      ? maxStickerInputBytes(contentType)
      : maxBytesForType(DEFAULT_LIMITS, category);
  if (file.size > maxBytes) {
    throw new MediaUploadError(
      `File exceeds the ${Math.round(maxBytes / (1024 * 1024))}MB limit`
    );
  }

  if (
    options.standardVideo &&
    category === "VIDEO" &&
    file.size >= 16 * 1024 ** 2 &&
    (options.purpose ?? "post") === "post"
  ) {
    reportStage("compressing");
    const prepared = await withVideoEncoder(() => {
      if (options.signal?.aborted) {
        return null;
      }
      return import("./prepare-video").then(({ prepareVideo }) =>
        prepareVideo(file, options.signal, report)
      );
    }).catch(() => null);
    try {
      if (options.signal?.aborted) {
        throw new MediaUploadError("Upload aborted");
      }
      report(0);
      reportStage("uploading");
      return await uploadMediaFile(prepared?.file ?? file, {
        ...options,
        standardVideo: false,
        width: prepared?.width ?? options.width,
        height: prepared?.height ?? options.height,
      });
    } finally {
      await prepared?.dispose();
    }
  }

  // Start the anonymous storage handshake while hashing and signing. Never
  // infer an origin from private configuration or a previous signed URL.
  if (typeof document !== "undefined") {
    const origin = document.querySelector<HTMLMetaElement>(
      'meta[name="asm-upload-origin"]'
    )?.content;
    if (origin) {
      preconnect(origin, { crossOrigin: "anonymous" });
    }
  }

  // Pre-compute content hash to check for server-side deduplication / reuse.
  // file.arrayBuffer() materializes the whole upload in memory. Multipart
  // videos skip that preflight pass, so their bytes go straight to storage
  // instead of being read and hashed once before the actual upload begins.
  const DEDUP_HASH_MAX_BYTES = MULTIPART_UPLOAD_THRESHOLD_BYTES;
  const sha256 =
    !options.viewOnce && file.size <= DEDUP_HASH_MAX_BYTES
      ? await computeFileSha256(file)
      : null;

  const initiateResponse = await fetch("/api/upload/initiate", {
    body: JSON.stringify({
      audioOverlayId: options.audioOverlayId ?? undefined,
      conversationId: options.messageConversationId ?? undefined,
      expectedViewerId: options.expectedViewerId,
      height: options.height ?? undefined,
      incognitoSessionId: options.incognitoSessionId,
      name: file.name || "attachment",
      purpose: options.purpose ?? "post",
      sha256: sha256 ?? undefined,
      size: file.size,
      type: contentType,
      viewOnce: options.viewOnce ?? false,
      width: options.width ?? undefined,
    }),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    method: "POST",
    signal: options.signal,
  });
  if (!initiateResponse.ok) {
    throw new MediaUploadError(await parseErrorMessage(initiateResponse));
  }
  const {
    mediaId,
    multipartUpload,
    status: initialStatus,
    uploadUrl,
  } = (await initiateResponse.json()) as {
    mediaId: string;
    multipartUpload: {
      partSize: number;
      partUrls?: string[];
      uploadId: string;
    } | null;
    status: UploadStatus;
    uploadUrl: string | null;
  };
  // Surface the id before any byte transfer so callers can discard the row if
  // the user cancels while it is still in flight. `owned` distinguishes a fresh
  // upload from a dedup hit onto a pre-existing row.
  options.onMediaId?.(mediaId, {
    owned: Boolean(uploadUrl || multipartUpload),
  });

  // Instant deduplication cache hit: existing media is already processed & READY
  if (initialStatus === "READY" && !uploadUrl) {
    report(100);
    return { mediaId, status: "READY" };
  }

  // Deduplication hit on an in-flight processing job: skip byte upload and join watcher
  if (
    !uploadUrl &&
    (initialStatus === "SCANNING" ||
      initialStatus === "PROCESSING" ||
      initialStatus === "QUARANTINED")
  ) {
    report(100);
    reportStage(uploadStatusToStage(initialStatus));
    if (!shouldWaitForProcessing) {
      return { mediaId, status: "QUEUED" };
    }
    const outcome = await watchMediaStatus(mediaId, {
      onStage: reportStage,
      signal: options.signal,
    });
    if (outcome.status === "READY") {
      return { mediaId, status: "READY" };
    }
    if (outcome.status === "DETACHED") {
      throw new MediaUploadError("Still processing - check back in a moment");
    }
    return {
      mediaId,
      rejectedReason: outcome.rejectedReason,
      status: "REJECTED",
    };
  }

  if (!uploadUrl && !multipartUpload) {
    throw new MediaUploadError("Upload URL was not provided");
  }

  if (multipartUpload) {
    await putMultipartToPresignedUrls(
      file,
      multipartUpload,
      mediaId,
      report,
      options.signal
    );
  } else if (uploadUrl) {
    await putToPresignedUrl(
      uploadUrl,
      file,
      contentType,
      report,
      options.signal
    );
  }

  let finalizeResponse: Response | null = null;
  const maxFinalizeAttempts = 4;
  for (let attempt = 1; attempt <= maxFinalizeAttempts; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- sequential retry on transient deployment errors
      finalizeResponse = await fetch("/api/upload/finalize", {
        body: JSON.stringify({ mediaId }),
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: options.signal,
      });
      if (
        finalizeResponse.ok ||
        (finalizeResponse.status < 500 && finalizeResponse.status !== 408)
      ) {
        break;
      }
    } catch (fetchError) {
      if (attempt === maxFinalizeAttempts || options.signal?.aborted) {
        throw fetchError;
      }
    }
    if (attempt < maxFinalizeAttempts) {
      // eslint-disable-next-line no-await-in-loop, no-promise-executor-return, promise/avoid-new -- transient deployment retry
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
  if (!finalizeResponse || !finalizeResponse.ok) {
    throw new MediaUploadError(
      finalizeResponse
        ? await parseErrorMessage(finalizeResponse)
        : "Failed to finalize upload"
    );
  }
  // Bytes are in quarantine; the pipeline owns the file from here.
  reportStage("queued");

  if (!shouldWaitForProcessing) {
    return { mediaId, status: "QUEUED" };
  }

  // Poll until the pipeline reaches a terminal state.
  const outcome = await watchMediaStatus(mediaId, {
    onStage: reportStage,
    signal: options.signal,
  });
  if (outcome.status === "READY") {
    return { mediaId, status: "READY" };
  }
  if (outcome.status === "DETACHED") {
    // Processing is still running server-side; surface as failure to the
    // composer while the pipeline continues independently.
    throw new MediaUploadError("Still processing - check back in a moment");
  }
  return {
    mediaId,
    rejectedReason: outcome.rejectedReason,
    status: "REJECTED",
  };
}

// Outcome of watching an in-flight pipeline row. `detached` means the watch
// gave up (deadline/auth) while the server keeps working - callers decide
// whether that is fatal or resumable.
export type StatusWatchOutcome =
  | { rejectedReason?: string | null; status: "REJECTED" }
  | { status: "READY" }
  | { reason: string; status: "DETACHED" };

/**
 * Drives stage callbacks from real /status polls until the row reaches a
 * terminal state. Used both right after finalize and to RE-ATTACH to items
 * whose composer unmounted mid-pipeline (draft restore).
 */
export async function watchMediaStatus(
  mediaId: string,
  options: {
    background?: boolean;
    onStage?: (stage: UploadStage) => void;
    signal?: AbortSignal;
  } = {}
): Promise<StatusWatchOutcome> {
  const reportStage =
    options.onStage ??
    (() => {
      // No action is required here.
    });
  const deadline =
    Date.now() + (options.background ? 30 * 60_000 : POLL_TIMEOUT_MS);
  const steadyMs = options.background ? 5000 : POLL_INTERVAL_MS;
  let waitIndex = 0;
  // oxlint-disable-next-line no-await-in-loop -- sequential status polling
  for (;;) {
    if (Date.now() > deadline) {
      // Processing continues server-side regardless; surface as detached so
      // restored drafts can re-watch later instead of dying with an error.
      return { reason: "watch deadline exceeded", status: "DETACHED" };
    }
    const delay = uploadStatusDelay(waitIndex, steadyMs);
    // eslint-disable-next-line no-await-in-loop, no-promise-executor-return, promise/avoid-new -- sequential polling with sleep
    await new Promise<void>((resolve) => {
      setTimeout(resolve, delay);
    });
    waitIndex += 1;
    if (options.signal?.aborted) {
      return { reason: "aborted", status: "DETACHED" };
    }
    // oxlint-disable-next-line no-await-in-loop -- sequential polling
    const poll = await fetch(`/api/media/${mediaId}/status`, {
      credentials: "same-origin",
      signal: options.signal,
    }).catch(() => null);
    if (!poll?.ok) {
      waitIndex = 2;
      if (!poll) {
        continue;
      }
      // Auth failures never heal by retrying - bail out immediately instead
      // of spinning until the deadline on every attachment.
      if (poll.status === 401 || poll.status === 403) {
        throw new MediaUploadError("Session expired - sign in and re-upload");
      }
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- sequential polling
    const state = (await poll.json()) as {
      rejectedReason?: string | null;
      status: UploadStatus;
    };
    // Real pipeline stages drive the composer's progress UI - each status
    // maps to a user-visible phase, nothing here is simulated.
    if (state.status === "QUARANTINED") {
      reportStage("queued");
    } else if (state.status === "SCANNING") {
      reportStage("scanning");
    } else if (state.status === "PROCESSING") {
      reportStage("processing");
    }
    if (TERMINAL_POLL_STATUSES.has(state.status)) {
      if (state.status === "READY") {
        return { status: "READY" };
      }
      return {
        rejectedReason: state.rejectedReason,
        status: "REJECTED",
      };
    }
  }
}
