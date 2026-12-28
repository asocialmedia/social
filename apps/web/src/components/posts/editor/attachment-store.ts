import { clientLog } from "@asm/config/debug";
import { MAX_POST_ATTACHMENTS } from "@asm/media";
import { toast } from "@asm/ui/lib/gooey-toast";
import { Upload } from "lucide-react";
import { createElement } from "react";
import { create } from "zustand";

import {
  patchAltText,
  rejectionCopy,
  uploadMediaFile,
  watchMediaStatus,
} from "@/lib/media/media-upload-client";
import type {
  StatusWatchOutcome,
  UploadStage,
} from "@/lib/media/media-upload-client";
import { watchPublished } from "@/lib/media/watch-published";
import type { ComposerMode } from "@/store/composer-store";
import { useComposerStore } from "@/store/composer-store";

// Single source of truth for composer attachments. Every PostEditor instance
// (inline feed editor, floating modal, mobile bar) mounts the SAME zustand
// store, so an upload started in one surface appears - with live pipeline
// stages - in all of them simultaneously.

// A completed upload is persisted to sessionStorage so a refresh or a quick
// navigation doesn't wipe the draft. Only the server media row + display
// metadata are stored - never the File object (it is not serializable);
// restored drafts render from mediaUrl. The composer mode the draft was
// authored in rides along: a gust video must reopen in the gust editor, not
// as a fleet attachment.
const STORAGE_KEY = "asm-composer-attachments";
const STORAGE_VERSION = 2;

export interface Attachment {
  standardVideo?: boolean;
  altText?: string;
  error?: string;
  file?: File;
  isUploading: boolean;
  mediaId?: string;
  mediaUrl?: string;
  name?: string;
  // The post may be submitted while server-side scanning and transcoding
  // continue. The media remains unavailable for serving until READY.
  isProcessing?: boolean;
  progress: number;
  // Real pipeline phase from the status poll - drives the stage UI. Absent
  // on fully-settled drafts.
  stage?: UploadStage;
  type?: string;
  // True when bytes finished but READY hasn't been observed yet in ANY
  // editor - a watcher keeps the stages flowing across remounts.
  resuming?: boolean;
}

interface StoredAttachment {
  altText?: string;
  mediaId: string;
  name: string;
  isProcessing?: boolean;
  resuming?: boolean;
  type: string;
}

interface StoredDraft {
  items?: StoredAttachment[];
  mode?: ComposerMode;
  version?: number;
}

function loadStoredDraft(): {
  attachments: Attachment[];
  mode?: ComposerMode;
} {
  if (typeof window === "undefined") {
    return { attachments: [] };
  }
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { attachments: [] };
    }
    const parsed = JSON.parse(raw) as StoredDraft;
    if (parsed.version !== STORAGE_VERSION) {
      return { attachments: [] };
    }
    const attachments = (parsed.items ?? []).map((item) => {
      let uploadState: Pick<
        Attachment,
        "isProcessing" | "isUploading" | "resuming" | "stage"
      >;
      if (item.resuming) {
        uploadState = {
          isUploading: true,
          resuming: true,
          stage: "queued",
        };
      } else if (item.isProcessing) {
        uploadState = {
          isProcessing: true,
          isUploading: false,
          stage: "queued",
        };
      } else {
        uploadState = { isUploading: false };
      }
      return {
        altText: item.altText,
        ...uploadState,
        mediaId: item.mediaId,
        // Restored drafts render straight from the serving URL.
        mediaUrl: `/api/media/${item.mediaId}`,
        name: item.name,
        progress: 100,
        type: item.type,
      };
    });
    return {
      attachments,
      // A mode is only meaningful alongside a real draft; an emptied draft
      // must not pin the next fresh composer to gust.
      mode: attachments.length > 0 ? parsed.mode : undefined,
    };
  } catch {
    return { attachments: [] };
  }
}

function persistAttachments(attachments: Attachment[]): void {
  if (typeof window === "undefined") {
    return;
  }
  const items: StoredAttachment[] = attachments
    .filter((attachment) => attachment.mediaId)
    .map((attachment) => ({
      altText: attachment.altText || undefined,
      isProcessing: attachment.isProcessing || undefined,
      mediaId: attachment.mediaId as string,
      name: attachment.name ?? attachment.file?.name ?? "attachment",
      resuming: attachment.isUploading || attachment.resuming || undefined,
      type: attachment.type ?? attachment.file?.type ?? "",
    }));
  // The draft's composer mode is captured live at every persist so a refresh
  // always reopens the composer exactly as the draft was left.
  const mode: ComposerMode | undefined =
    items.length > 0 ? useComposerStore.getState().mode : undefined;
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        items,
        mode,
        version: STORAGE_VERSION,
      } satisfies StoredDraft)
    );
  } catch {
    // Storage may be unavailable; the draft is simply not persisted.
  }
}

function clearStoredAttachments(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

// Non-serializable per-file abort controllers live outside the store.
const controllers = new Map<string, AbortController>();
// One background status watcher per media id. Aborted when the attachment is
// removed or the composer resets so detached loops stop polling /status.
const watchControllers = new Map<string, AbortController>();
let hydrated = false;

// Fire-and-forget server discard for an unclaimed draft upload. The
// abandoned-upload sweep remains the eventual backstop; this makes removal
// instant instead of leaving orphaned bytes until the grace period lapses.
function discardServerDraft(mediaId: string | undefined): void {
  if (!mediaId) {
    return;
  }
  void (async () => {
    try {
      await fetch(`/api/media/${mediaId}/draft-discard`, {
        credentials: "same-origin",
        method: "DELETE",
      });
    } catch {
      // Network hiccups leave the sweep as backstop.
    }
  })();
}

interface ComposerAttachmentState {
  attachments: Attachment[];
  cancelUpload: (fileName: string) => void;
  // One-shot: restore persisted drafts and resume their pipeline watchers.
  hydrate: () => void;
  isUploading: boolean;
  removeAttachment: (fileName: string) => void;
  reorderAttachments: (ordered: Attachment[]) => void;
  replaceAttachment: (fileName: string, edited: File) => Promise<void>;
  reset: () => void;
  retryUpload: (fileName: string) => Promise<void>;
  setAltText: (fileName: string, altText: string) => void;
  // Shared one-at-a-time gate: sound + thumbnail uploads raise it too, so
  // every upload button disables while any of them is in flight.
  setUploading: (isUploading: boolean) => void;
  startUpload: (
    incomingFiles: File[],
    opts?: { audioOverlayId?: string | null; standardVideo?: boolean }
  ) => Promise<void>;
}

export const useComposerAttachmentStore = create<ComposerAttachmentState>()((
  set,
  get
) => {
  // Single mutation funnel: swap the list, then mirror it to storage.
  const commit = (next: Attachment[]): void => {
    persistAttachments(next);
    set({ attachments: next });
  };

  const dropAttachment = (fileName: string): void => {
    commit(
      get().attachments.filter((a) => (a.file?.name ?? a.name) !== fileName)
    );
  };

  // Alt text typed before the media row existed (upload still initiating)
  // saves to the server the moment initiate lands. Later edits go out
  // immediately from setAltText.
  const flushPendingAltText = (fileName: string): void => {
    const target = get().attachments.find(
      (a) => (a.file?.name ?? a.name) === fileName
    );
    const { altText, mediaId } = target ?? {};
    if (!mediaId || !altText) {
      return;
    }
    void (async () => {
      const ok = await patchAltText(mediaId, altText);
      if (!ok) {
        clientLog.error("Failed to save alt text for:", fileName);
      }
    })();
  };

  function applyWatchOutcome(
    mediaId: string,
    outcome: StatusWatchOutcome
  ): void {
    if (
      !get().attachments.some((attachment) => attachment.mediaId === mediaId)
    ) {
      return;
    }
    if (outcome.status === "DETACHED") {
      // The watch deadline expired while the pipeline still runs. Leave a
      // resumable marker so retryUpload can re-attach a watcher without the
      // original bytes instead of stranding the tile in processing forever.
      commit(
        get().attachments.map((attachment) =>
          attachment.mediaId === mediaId
            ? {
                ...attachment,
                error: "Still processing - check back in a moment",
                isProcessing: false,
                resuming: true,
              }
            : attachment
        )
      );
      return;
    }
    if (outcome.status === "REJECTED") {
      toast({
        description: rejectionCopy(outcome.rejectedReason),
        title: "Attachment Removed",
        variant: "destructive",
      });
      commit(get().attachments.filter((a) => a.mediaId !== mediaId));
      return;
    }
    commit(
      get().attachments.map((a) =>
        a.mediaId === mediaId
          ? {
              ...a,
              isProcessing: false,
              isUploading: false,
              resuming: false,
              stage: undefined,
            }
          : a
      )
    );
  }

  function watchProcessingInBackground(mediaId: string): void {
    // A re-attached watcher supersedes the previous loop for the same media.
    watchControllers.get(mediaId)?.abort();
    const controller = new AbortController();
    watchControllers.set(mediaId, controller);
    void (async () => {
      try {
        const outcome = await watchMediaStatus(mediaId, {
          onStage: (stage) => {
            set({
              attachments: get().attachments.map((attachment) =>
                attachment.mediaId === mediaId
                  ? { ...attachment, stage }
                  : attachment
              ),
            });
          },
          signal: controller.signal,
        });
        // Aborted loops (removal, reset, superseded watcher) leave no outcome:
        // the attachment is gone or a fresher loop owns it.
        if (controller.signal.aborted) {
          return;
        }
        applyWatchOutcome(mediaId, outcome);
      } catch {
        // The persisted processing marker re-attaches a watcher when the
        // composer mounts again after a transient auth or network failure.
      } finally {
        if (watchControllers.get(mediaId) === controller) {
          watchControllers.delete(mediaId);
        }
      }
    })();
  }

  return {
    attachments: [],
    cancelUpload: (fileName) => {
      // Same mechanics as removal: abort the transfer, discard any
      // already-initiated server draft, drop local state.
      get().removeAttachment(fileName);
    },
    hydrate: () => {
      if (hydrated) {
        return;
      }
      hydrated = true;
      const stored = loadStoredDraft();
      if (stored.attachments.length === 0) {
        return;
      }
      // The draft was authored in a specific composer mode; put the composer
      // back there so the restored video lands in its own upload area (gust
      // editor) instead of presenting itself as a fleet attachment.
      const composer = useComposerStore.getState();
      if (stored.mode && composer.mode !== stored.mode) {
        composer.setMode(stored.mode);
      }
      // Deferred so the restored draft pops in right after the first paint.
      queueMicrotask(() => set({ attachments: stored.attachments }));
      for (const item of stored.attachments.filter(
        (attachment) =>
          (attachment.resuming || attachment.isProcessing) && attachment.mediaId
      )) {
        watchProcessingInBackground(item.mediaId as string);
      }
    },
    isUploading: false,
    removeAttachment: (fileName) => {
      // Abort mid-flight first - the aborted-catch cleans quietly.
      controllers.get(fileName)?.abort();
      const removed = get().attachments.find(
        (a) => (a.file?.name ?? a.name) === fileName
      );
      if (removed) {
        if (removed.mediaId) {
          // Stop the background status loop so it doesn't keep polling
          // /status for media the composer no longer tracks.
          watchControllers.get(removed.mediaId)?.abort();
          watchControllers.delete(removed.mediaId);
        }
        discardServerDraft(removed.mediaId);
      }
      dropAttachment(fileName);
    },
    reorderAttachments: (ordered) => {
      commit(ordered);
    },
    replaceAttachment: async (fileName, edited) => {
      const original = get().attachments;
      const index = original.findIndex(
        (item) => (item.file?.name ?? item.name) === fileName
      );
      if (index === -1) {
        return;
      }
      const previous = original[index];
      get().removeAttachment(fileName);
      if (get().isUploading) {
        // oxlint-disable-next-line promise/avoid-new -- Resume the edited upload when the current batch releases its gate.
        await new Promise<void>((resolve) => {
          const unsubscribe = useComposerAttachmentStore.subscribe((state) => {
            if (!state.isUploading) {
              unsubscribe();
              resolve();
            }
          });
        });
      }
      await get().startUpload([edited]);
      const replacement = get().attachments.find(
        (item) => item.file === edited
      );
      if (!replacement) {
        return;
      }
      const ordered = get().attachments.filter((item) => item !== replacement);
      ordered.splice(index, 0, replacement);
      get().reorderAttachments(ordered);
      if (previous.altText) {
        get().setAltText(edited.name, previous.altText);
      }
    },
    reset: () => {
      for (const item of get().attachments) {
        if (item.mediaId && item.isProcessing) {
          void watchPublished(item.mediaId);
        }
      }
      // Successful submit: attachments are now owned by the post, so
      // nothing is discarded server-side - only draft state goes away.
      controllers.clear();
      for (const watcher of watchControllers.values()) {
        watcher.abort();
      }
      watchControllers.clear();
      clearStoredAttachments();
      set({ attachments: [], isUploading: false });
    },
    retryUpload: async (fileName) => {
      const target = get().attachments.find(
        (a) => (a.file?.name ?? a.name) === fileName
      );
      if (!target || target.isUploading || get().isUploading) {
        return;
      }
      const { file, mediaId, stage: lastStage } = target;

      // If we already have a mediaId and the failure was past the byte upload
      // (queued/scanning/processing or timeout), resume by re-watching the
      // pipeline instead of re-uploading bytes.
      const canResumeWatch =
        Boolean(mediaId) &&
        lastStage !== "uploading" &&
        (target.resuming || target.error?.includes("Still processing"));

      if (canResumeWatch && mediaId) {
        set({ isUploading: true });
        commit(
          get().attachments.map((a) =>
            (a.file?.name ?? a.name) === fileName
              ? { ...a, error: undefined, isUploading: true, resuming: true }
              : a
          )
        );
        try {
          const outcome = await watchMediaStatus(mediaId, {
            onStage: (stage) => {
              set({
                attachments: get().attachments.map((a) =>
                  (a.file?.name ?? a.name) === fileName ? { ...a, stage } : a
                ),
              });
            },
          });
          if (outcome.status === "READY") {
            commit(
              get().attachments.map((a) =>
                (a.file?.name ?? a.name) === fileName
                  ? {
                      ...a,
                      error: undefined,
                      isUploading: false,
                      resuming: false,
                      stage: undefined,
                    }
                  : a
              )
            );
            persistAttachments(get().attachments);
          } else if (outcome.status === "REJECTED") {
            toast({
              description: rejectionCopy(outcome.rejectedReason),
              title: "Attachment Removed",
              variant: "destructive",
            });
            commit(
              get().attachments.filter(
                (a) => (a.file?.name ?? a.name) !== fileName
              )
            );
          } else {
            // DETACHED again - keep retryable
            commit(
              get().attachments.map((a) =>
                (a.file?.name ?? a.name) === fileName
                  ? {
                      ...a,
                      error: "Still processing - check back in a moment",
                      isUploading: false,
                    }
                  : a
              )
            );
          }
        } catch (error: unknown) {
          const message =
            error instanceof Error ? error.message : "Watch failed";
          commit(
            get().attachments.map((a) =>
              (a.file?.name ?? a.name) === fileName
                ? { ...a, error: message, isUploading: false }
                : a
            )
          );
        } finally {
          set({ isUploading: false });
        }
        return;
      }

      // Otherwise re-upload the original bytes (failed during initiate/PUT/finalize)
      if (!file) {
        toast({
          description: "Original file unavailable - please re-select it",
          title: "Retry Failed",
          variant: "destructive",
        });
        return;
      }
      const controller = new AbortController();
      controllers.set(file.name, controller);
      set({ isUploading: true });
      commit(
        get().attachments.map((a) =>
          (a.file?.name ?? a.name) === fileName
            ? {
                ...a,
                error: undefined,
                isUploading: true,
                progress: 0,
                stage: "uploading" as UploadStage,
              }
            : a
        )
      );
      try {
        const result = await uploadMediaFile(file, {
          standardVideo: target.standardVideo,
          onProgress: (percent) => {
            set({
              attachments: get().attachments.map((a) =>
                (a.file?.name ?? a.name) === fileName
                  ? { ...a, progress: percent }
                  : a
              ),
            });
          },
          onStage: (stage) => {
            set({
              attachments: get().attachments.map((a) =>
                (a.file?.name ?? a.name) === fileName ? { ...a, stage } : a
              ),
            });
          },
          purpose: "post",
          signal: controller.signal,
          waitForProcessing: false,
        });
        if (result.status === "REJECTED") {
          toast({
            description: rejectionCopy(result.rejectedReason),
            title: "Attachment Removed",
            variant: "destructive",
          });
          commit(
            get().attachments.filter(
              (a) => (a.file?.name ?? a.name) !== fileName
            )
          );
        } else {
          commit(
            get().attachments.map((a) =>
              (a.file?.name ?? a.name) === fileName
                ? {
                    ...a,
                    error: undefined,
                    isProcessing: result.status === "QUEUED",
                    isUploading: false,
                    mediaId: result.mediaId,
                    mediaUrl: `/api/media/${result.mediaId}`,
                    stage: result.status === "QUEUED" ? "queued" : undefined,
                  }
                : a
            )
          );
          persistAttachments(get().attachments);
          flushPendingAltText(fileName);
          if (result.status === "QUEUED") {
            watchProcessingInBackground(result.mediaId);
          }
        }
      } catch (error: unknown) {
        controllers.delete(file.name);
        if (controller.signal.aborted) {
          dropAttachment(file.name);
          return;
        }
        clientLog.error("Retry failed:", error);
        const message =
          error instanceof Error ? error.message : "Upload failed";
        const isTimeout = message.includes("Still processing");
        toast({
          description: isTimeout
            ? "Still processing - you can retry again"
            : "Retry failed - try again?",
          title: isTimeout ? "Processing Delayed" : "Upload Failed",
          variant: "destructive",
        });
        commit(
          get().attachments.map((a) =>
            (a.file?.name ?? a.name) === fileName
              ? {
                  ...a,
                  error: message,
                  isUploading: false,
                  resuming: isTimeout ? true : undefined,
                }
              : a
          )
        );
      }
      controllers.delete(file.name);
      set({ isUploading: false });
    },
    setAltText: (fileName, altText) => {
      const target = get().attachments.find(
        (a) => (a.file?.name ?? a.name) === fileName
      );
      if (!target) {
        return;
      }
      commit(
        get().attachments.map((a) =>
          (a.file?.name ?? a.name) === fileName ? { ...a, altText } : a
        )
      );
      // The media row exists from initiation onward, so edits save
      // immediately; pre-initiation edits stay local until
      // flushPendingAltText runs once the row lands.
      if (target.mediaId) {
        void (async () => {
          const ok = await patchAltText(target.mediaId as string, altText);
          if (!ok) {
            clientLog.error("Failed to save alt text for:", fileName);
          }
        })();
      }
    },
    setUploading: (isUploading) => {
      set({ isUploading });
    },
    startUpload: async (incomingFiles, opts) => {
      const { attachments, isUploading } = get();
      if (isUploading) {
        toast({
          description: "One upload at a time, hang tight!",
          icon: createElement(Upload),
          title: "Upload in Progress",
        });
        return;
      }

      // Bunch guard: oversized drops keep only what fits under the cap.
      let files = incomingFiles;
      const remainingCapacity = MAX_POST_ATTACHMENTS - attachments.length;
      if (files.length > remainingCapacity) {
        const kept = files.slice(0, Math.max(remainingCapacity, 0));
        const discarded = files.length - kept.length;
        toast({
          description:
            kept.length === 0
              ? `Only ${MAX_POST_ATTACHMENTS} items at a time - remove something first.`
              : `Only ${MAX_POST_ATTACHMENTS} items at a time - kept the first ${kept.length}, skipped ${discarded}.`,
          title: "Attachment Limit",
          variant: "destructive",
        });
        if (kept.length === 0) {
          return;
        }
        files = kept;
      }

      set({ isUploading: true });
      commit([
        ...attachments,
        ...files.map((file) => ({
          file,
          isUploading: true,
          progress: 0,
          stage: "uploading" as UploadStage,
          standardVideo: opts?.standardVideo,
        })),
      ]);

      await Promise.all(
        files.map(async (file) => {
          const controller = new AbortController();
          controllers.set(file.name, controller);
          try {
            const result = await uploadMediaFile(file, {
              standardVideo: opts?.standardVideo,
              audioOverlayId: opts?.audioOverlayId ?? undefined,
              onProgress: (percent) => {
                set({
                  attachments: get().attachments.map((a) =>
                    a.file === file ? { ...a, progress: percent } : a
                  ),
                });
              },
              onStage: (stage) => {
                set({
                  attachments: get().attachments.map((a) =>
                    a.file === file ? { ...a, stage } : a
                  ),
                });
              },
              purpose: "post",
              signal: controller.signal,
              waitForProcessing: false,
            });
            if (result.status === "REJECTED") {
              toast({
                description: rejectionCopy(result.rejectedReason),
                title: "Attachment Removed",
                variant: "destructive",
              });
              commit(
                get().attachments.filter(
                  (a) => (a.file?.name ?? a.name) !== file.name
                )
              );
            } else {
              set({
                attachments: get().attachments.map((a) =>
                  a.file === file
                    ? {
                        ...a,
                        isProcessing: result.status === "QUEUED",
                        isUploading: false,
                        mediaId: result.mediaId,
                        mediaUrl: `/api/media/${result.mediaId}`,
                        stage:
                          result.status === "QUEUED" ? "queued" : undefined,
                      }
                    : a
                ),
              });
              persistAttachments(get().attachments);
              flushPendingAltText(file.name);
              if (result.status === "QUEUED") {
                watchProcessingInBackground(result.mediaId);
              }
            }
          } catch (error: unknown) {
            // React Compiler cannot lower try/finally; cleanup happens on
            // each exit path explicitly.
            controllers.delete(file.name);
            if (controller.signal.aborted) {
              // Deliberate cancel: quiet local cleanup - the server-side
              // discard was issued by removeAttachment before the abort.
              dropAttachment(file.name);
              return;
            }
            clientLog.error("Upload failed:", error);
            const message =
              error instanceof Error ? error.message : "Upload failed";
            const isTimeout = message.includes("Still processing");
            toast({
              description: isTimeout
                ? "Upload timed out - tap retry to continue where it left off"
                : "Couldn't upload that file, try again?",
              title: isTimeout ? "Processing Delayed" : "Upload Failed",
              variant: "destructive",
            });
            // Keep the tile for retry instead of dropping it - preserve the
            // file so retry can resume from the last stage (re-upload or re-watch).
            commit(
              get().attachments.map((a) =>
                a.file === file
                  ? {
                      ...a,
                      error: message,
                      isUploading: false,
                      resuming: isTimeout ? true : undefined,
                    }
                  : a
              )
            );
          }
          controllers.delete(file.name);
        })
      );
      set({ isUploading: false });
    },
  };
});

// Keep the persisted draft's mode in lockstep with the composer toggle: a
// gust draft switched to fleet (ModeToggle) must survive a refresh as a
// fleet draft, and vice versa. Only drafts with attachments carry a mode.
if (typeof window !== "undefined") {
  useComposerStore.subscribe((state, prevState) => {
    if (state.mode === prevState.mode) {
      return;
    }
    const { attachments } = useComposerAttachmentStore.getState();
    if (attachments.length === 0) {
      return;
    }
    persistAttachments(attachments);
  });
}

// Test seam: allows isolation between store-touching tests.
export function __resetComposerAttachmentStoreForTests(): void {
  hydrated = false;
  controllers.clear();
  for (const watcher of watchControllers.values()) {
    watcher.abort();
  }
  watchControllers.clear();
  useComposerAttachmentStore.setState({
    attachments: [],
    isUploading: false,
  });
  clearStoredAttachments();
}
