// Shared send logic for the inline eddie composer and the floating bar,
// ported from web's CommentInput + use-comment-attachments:
// - draft text per (post, parent) that survives unmounts
// - one attachment, images and GIFs only, uploaded with purpose "comment"
//   and submitted after finalization (the server re-checks ownership and type)
// - limits: 2000 words / 10000 chars, counter from 80%
// - send posts through POST /api/posts/:id/comments, merges the returned
//   eddie into the thread, clears the draft, toasts like web
import type { ZephSticker } from "@asm/media";
import {
  eddieScope,
  firstEddieChange,
  sendEddieOnce,
  useSendingEddie,
} from "@asm/ui/lib/eddie-outbox";
import {
  eddieSessionSignal,
  waitForEddieTask,
} from "@asm/ui/lib/eddie-session";
import { create } from "zustand";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import {
  downloadGif,
  downloadSticker,
  zephAsset,
  pickPhotosAndVideos,
} from "@/features/composer/lib/pick-media";
import type { KlipyGif } from "@/features/composer/lib/pick-media";
import { createEddie } from "@/features/composer/lib/publish-api";
import type { FeedComment } from "@/features/feed/lib/feed-api";
import { MAX_COMMENT_ATTACHMENTS } from "@/features/media-upload/lib/upload-policy";
import {
  attachmentActions,
  getScopeAttachments,
  scopeReadiness,
  useScopeAttachments,
} from "@/features/media-upload/state/attachment-store";
import type { PickedMedia } from "@/features/media-upload/state/attachment-store";
import { applyCountDelta } from "@/features/post/lib/comment-count-deltas";
import { haptic } from "@/lib/interaction/haptics";

import { awaitEddieUpload } from "../lib/await-eddie-upload";
import { eddieReceipts, emitEddieCreated } from "../lib/eddie-events";
import {
  eddieDraftKey,
  useEddieComposerStore,
} from "../state/eddie-composer-store";

export const MAX_EDDIE_WORDS = 2000;
export const MAX_EDDIE_CHARS = 10_000;

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

interface Download {
  asset: KlipyGif | ReturnType<typeof zephAsset>;
  result: Promise<string | null>;
  failed?: boolean;
}

const useDownloads = create<Record<string, Download | undefined>>(() => ({}));

export function useEddieSender(postId: string, parentId?: string | null) {
  const { user } = useSessionContext();
  const destination = { postId, parentId, viewerId: user?.id ?? "" };
  const queueKey = eddieScope(destination);
  const key = eddieDraftKey(queueKey);
  const scope = `eddie:${queueKey}`;
  const canAttach =
    !postId.includes("://") && !/^(?:at|https)%3A/iu.test(postId);
  const download = useDownloads((state) => state[scope]);
  const text = useEddieComposerStore((state) => state.drafts[key] ?? "");
  const setDraft = useEddieComposerStore((state) => state.setDraft);
  const attachments = useScopeAttachments(scope);
  const sending = useSendingEddie(queueKey);

  const { hasError, isBusy } = scopeReadiness(attachments);
  const words = wordCount(text);
  const nearLimit =
    words >= MAX_EDDIE_WORDS * 0.8 || text.length >= MAX_EDDIE_CHARS * 0.8;
  const exceeded = words > MAX_EDDIE_WORDS || text.length > MAX_EDDIE_CHARS;
  const hasContent =
    text.trim().length > 0 || attachments.length > 0 || Boolean(download);
  const canSubmit =
    hasContent && !exceeded && !hasError && !download?.failed && !sending;

  const addPicked = (picked: PickedMedia[]) => {
    if (!user || picked.length === 0) {
      return;
    }
    const result = attachmentActions.add(scope, picked, {
      expectedViewerId: user.id,
      max: MAX_COMMENT_ATTACHMENTS,
      purpose: "comment",
      waitForProcessing: false,
    });
    if (result.rejected) {
      toast({
        description: "Eddies take one image or GIF.",
        title: "Not allowed with this media",
        variant: "destructive",
      });
    }
  };

  const pickImage = async () => {
    const signal = eddieSessionSignal(destination.viewerId);
    if (signal.aborted) {
      return;
    }
    try {
      const picked = await pickPhotosAndVideos({
        imagesOnly: true,
        remaining: 1,
      });
      if (!signal.aborted) {
        addPicked(picked);
      }
    } catch {
      if (signal.aborted) {
        return;
      }
      haptic("error");
      toast({
        description: "Couldn't open your photos, check app permissions?",
        title: "Photos Unavailable",
        variant: "destructive",
      });
    }
  };

  const pickAsset = (asset: Download["asset"]) => {
    const signal = eddieSessionSignal(destination.viewerId);
    if (signal.aborted) {
      return;
    }
    const result: Download["result"] = waitForEddieTask(
      "sticker" in asset ? downloadSticker(asset) : downloadGif(asset),
      signal
    )
      .then((picked) => {
        if (useDownloads.getState()[scope]?.result !== result) {
          return null;
        }
        if (signal.aborted) {
          throw new Error("Account changed");
        }
        addPicked([picked]);
        const [tile] = getScopeAttachments(scope);
        if (tile) {
          useDownloads.setState({ [scope]: undefined });
          return tile.localId;
        }
        useDownloads.setState({ [scope]: { asset, result, failed: true } });
        return null;
      })
      .catch(() => {
        if (useDownloads.getState()[scope]?.result === result) {
          useDownloads.setState({ [scope]: { asset, result, failed: true } });
          if (!signal.aborted) {
            haptic("error");
          }
        }
        return null;
      });
    useDownloads.setState({ [scope]: { asset, result } });
  };

  const [selected] = attachments;
  const send = async (): Promise<FeedComment | null> => {
    const signal = eddieSessionSignal(destination.viewerId);
    if (!canSubmit || !user) {
      return null;
    }
    if (signal.aborted) {
      toast({
        description:
          "Your session changed. Reopen this post to send your draft.",
        title: "Eddie not sent",
        variant: "destructive",
      });
      return null;
    }
    const preview =
      selected?.uri ??
      (download && (download.asset.preview || download.asset.url));
    const content = text.trim();
    haptic();
    try {
      const comment = await sendEddieOnce(
        { ...destination, content, preview },
        async () => {
          const localId = selected?.localId ?? (await download?.result);
          return localId
            ? await awaitEddieUpload(scope, localId, signal)
            : undefined;
        },
        async (mediaIds) => {
          if (signal.aborted) {
            throw new Error("Account changed");
          }
          const created = await eddieReceipts.publish(
            { ...destination, mediaId: mediaIds[0] },
            (submissionId) =>
              createEddie(
                postId,
                {
                  content,
                  expectedViewerId: user.id,
                  mediaIds,
                  parentId: parentId ?? undefined,
                  submissionId,
                },
                signal
              )
          );
          if (useEddieComposerStore.getState().drafts[key] === text) {
            setDraft(key, "");
          }
          if (
            mediaIds.length &&
            getScopeAttachments(scope).some(
              (item) => item.mediaId === mediaIds[0]
            )
          ) {
            attachmentActions.clear(scope, { discard: false });
          }
          if (signal.aborted) {
            return created;
          }
          emitEddieCreated(postId, created);
          if (firstEddieChange(created.id, 1)) {
            applyCountDelta({ field: "comments", postId }, 1);
          }
          return created;
        }
      );
      if (signal.aborted) {
        return null;
      }
      if (comment) {
        toast({
          description: "Your eddie was posted.",
          title: "Eddie Created",
        });
      }
      return comment;
    } catch {
      if (signal.aborted) {
        return null;
      }
      haptic("error");
      toast({
        description: preview
          ? "Couldn't post your eddie. Check the attachment and try again."
          : "Couldn't post your eddie. Your draft is still here. Try again.",
        title: "Eddie Failed",
        variant: "destructive",
      });
      return null;
    }
  };

  const tiles =
    download && !selected
      ? [
          {
            uri: download.asset.preview || download.asset.url,
            localId: "attachment-download",
            status: download.failed
              ? ("error" as const)
              : ("uploading" as const),
            isGif: !("sticker" in download.asset),
            error: download.failed ? "Download failed. Retry" : null,
          },
        ]
      : attachments;

  return {
    attachments: sending ? [] : tiles,
    canAttach,
    canSubmit,
    exceeded,
    isBusy,
    nearLimit,
    pickGif: pickAsset,
    pickSticker: (sticker: ZephSticker) => pickAsset(zephAsset(sticker)),
    pickImage,
    removeAttachment: (localId: string) => {
      if (localId === "attachment-download") {
        useDownloads.setState({ [scope]: undefined });
      } else {
        attachmentActions.remove(localId);
      }
    },
    retryAttachment: (localId: string) => {
      if (localId === "attachment-download" && download) {
        pickAsset(download.asset);
      } else {
        attachmentActions.retry(localId);
      }
    },
    send,
    sending,
    setText: (value: string) => {
      if (!sending) {
        setDraft(key, value);
      }
    },
    text: sending ? "" : text,
    words,
  };
}
