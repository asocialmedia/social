// Shared send logic for the inline eddie composer and the floating bar,
// ported from web's CommentInput + use-comment-attachments:
// - draft text per (post, parent) that survives unmounts
// - one attachment, images and GIFs only, uploaded with purpose "comment"
//   and submitted after finalization (the server re-checks ownership and type)
// - limits: 2000 words / 10000 chars, counter from 80%
// - send posts through POST /api/posts/:id/comments, merges the returned
//   eddie into the thread, clears the draft, toasts like web
import {
  eddieScope,
  firstEddieChange,
  sendEddieOnce,
  useSendingEddie,
} from "@asm/ui/lib/eddie-outbox";
import { create } from "zustand";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";
import {
  downloadGif,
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
  gif: KlipyGif;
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
    if (picked.length === 0) {
      return;
    }
    const result = attachmentActions.add(scope, picked, {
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
    try {
      addPicked(await pickPhotosAndVideos({ imagesOnly: true, remaining: 1 }));
    } catch {
      haptic("error");
      toast({
        description: "Couldn't open your photos, check app permissions?",
        title: "Photos Unavailable",
        variant: "destructive",
      });
    }
  };

  const pickGif = (gif: KlipyGif) => {
    const result: Download["result"] = downloadGif(gif)
      .then((picked) => {
        if (useDownloads.getState()[scope]?.result !== result) {
          return null;
        }
        addPicked([picked]);
        const [tile] = getScopeAttachments(scope);
        if (tile) {
          useDownloads.setState({ [scope]: undefined });
          return tile.localId;
        }
        useDownloads.setState({ [scope]: { gif, result, failed: true } });
        return null;
      })
      .catch(() => {
        if (useDownloads.getState()[scope]?.result === result) {
          useDownloads.setState({ [scope]: { gif, result, failed: true } });
          haptic("error");
        }
        return null;
      });
    useDownloads.setState({ [scope]: { gif, result } });
  };

  const [selected] = attachments;
  const send = async (): Promise<FeedComment | null> => {
    if (!canSubmit || !user) {
      return null;
    }
    const preview =
      selected?.uri ?? (download && (download.gif.preview || download.gif.url));
    const content = text.trim();
    haptic();
    try {
      const comment = await sendEddieOnce(
        { ...destination, content, preview },
        async () => {
          const localId = selected?.localId ?? (await download?.result);
          return localId ? await awaitEddieUpload(scope, localId) : undefined;
        },
        async (mediaIds) => {
          const created = await eddieReceipts.publish(mediaIds[0], () =>
            createEddie(postId, {
              content,
              mediaIds,
              parentId: parentId ?? undefined,
            })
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
          emitEddieCreated(postId, created);
          if (firstEddieChange(created.id, 1)) {
            applyCountDelta({ field: "comments", postId }, 1);
          }
          return created;
        }
      );
      if (comment) {
        toast({
          description: "Your eddie was posted.",
          title: "Eddie Created",
        });
      }
      return comment;
    } catch {
      haptic("error");
      toast({
        description:
          "Couldn't post your eddie. Check the attachment and try again.",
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
            uri: download.gif.preview || download.gif.url,
            localId: "gif-download",
            status: download.failed
              ? ("error" as const)
              : ("uploading" as const),
            isGif: true,
            error: download.failed ? "GIF download failed. Retry" : null,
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
    pickGif,
    pickImage,
    removeAttachment: (localId: string) => {
      if (localId === "gif-download") {
        useDownloads.setState({ [scope]: undefined });
      } else {
        attachmentActions.remove(localId);
      }
    },
    retryAttachment: (localId: string) => {
      if (localId === "gif-download" && download) {
        pickGif(download.gif);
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
