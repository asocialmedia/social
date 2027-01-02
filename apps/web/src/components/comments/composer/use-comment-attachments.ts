"use client";

import { clientLog } from "@asm/config/debug";
import type { ZephSticker } from "@asm/media";
import {
  eddieSessionSignal,
  waitForEddieTask,
} from "@asm/ui/lib/eddie-session";
import { create } from "zustand";

import { useToast } from "@/lib/gooey-toast";
import { uploadMediaFile } from "@/lib/media/media-upload-client";

import type { KlipyGif } from "./klipy-gif-picker";

interface Source {
  file?: File;
  gif?: KlipyGif;
  sticker?: ZephSticker;
  objectUrl: string;
}
export interface CommentAttachmentDraft extends Source {
  isUploading: boolean;
  mediaId?: string;
  upload: Promise<string | undefined>;
}

// One attachment per viewer/post/reply, shared by floating and inline editors.
// Keep a failed tile and its original File so Send can retry without repicking.
const useTiles = create<Record<string, CommentAttachmentDraft>>(() => ({}));

async function downloadFile({ gif, sticker }: Source, signal: AbortSignal) {
  const url = sticker?.path ?? gif?.url;
  if (!url) {
    return;
  }
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok) {
    throw new Error("Attachment download failed");
  }
  if (sticker) {
    return new File(
      [await response.blob()],
      sticker.path.split("/").pop() ?? "zeph.webp",
      { type: "image/webp" }
    );
  }
  return new File([await response.blob()], `${gif?.slug || "gif"}.gif`, {
    type: "image/gif",
  });
}

function remove(scope: string, published = false) {
  const { [scope]: item, ...rest } = useTiles.getState();
  if (!published && item?.file) {
    URL.revokeObjectURL(item.objectUrl);
  }
  useTiles.setState(rest, true);
}

export function useCommentAttachments(scope: string, viewerId: string) {
  const { toast } = useToast();
  const attachment = useTiles((state) => state[scope]);
  function begin(source: Source) {
    const signal = eddieSessionSignal(viewerId);
    async function transfer() {
      const file = source.file ?? (await downloadFile(source, signal));
      if (!file || signal.aborted) {
        return;
      }
      const result = await uploadMediaFile(file, {
        expectedViewerId: viewerId,
        signal,
        purpose: "comment",
        waitForProcessing: false,
      });
      if (result.status === "REJECTED") {
        return;
      }
      return result.mediaId;
    }
    async function uploadInSession(): Promise<string | undefined> {
      try {
        return await waitForEddieTask(transfer(), signal);
      } catch (error) {
        if (!signal.aborted) {
          clientLog.error("Eddie attachment failed", error);
        }
      }
    }
    const upload: CommentAttachmentDraft["upload"] = uploadInSession().then(
      (mediaId) => {
        if (useTiles.getState()[scope]?.upload !== upload) {
          return;
        }
        useTiles.setState({
          [scope]: { ...source, upload, isUploading: false, mediaId },
        });
        if (!mediaId && !signal.aborted) {
          toast({
            title: "Upload failed",
            description: "Send again to retry or remove this attachment.",
            variant: "destructive",
          });
        }
        return mediaId;
      }
    );
    useTiles.setState({ [scope]: { ...source, upload, isUploading: true } });
    return upload;
  }
  function hasSpace(count: number) {
    if (eddieSessionSignal(viewerId).aborted) {
      return false;
    }
    if (count > 1 || useTiles.getState()[scope]) {
      toast({
        description: "An eddie can hold only 1 image or GIF.",
        title: "Attachment Limit",
        variant: "destructive",
      });
      return false;
    }
    return true;
  }
  async function startUpload(files: File[]) {
    const images = files.filter(
      (file) => file.type.startsWith("image/") && file.type !== "image/svg+xml"
    );
    const [file] = images;
    if (!file) {
      toast({
        description: "Eddies support images and GIFs only.",
        title: "Unsupported File",
        variant: "destructive",
      });
      return;
    }
    if (hasSpace(images.length)) {
      await begin({ file, objectUrl: URL.createObjectURL(file) });
    }
  }
  function startGif(gif: KlipyGif) {
    if (hasSpace(1)) {
      void begin({ gif, objectUrl: gif.preview || gif.url });
    }
  }
  async function prepare() {
    const current = useTiles.getState()[scope];
    if (current?.upload !== attachment?.upload) {
      throw new Error("Eddie draft changed");
    }
    if (!current) {
      return;
    }
    if (current.isUploading || current.mediaId) {
      return await current.upload;
    }
    return await begin({
      file: current.file,
      gif: current.gif,
      sticker: current.sticker,
      objectUrl: current.objectUrl,
    });
  }
  return {
    attachments: attachment ? [attachment] : [],
    isUploading: Boolean(attachment?.isUploading),
    prepare,
    removeAttachment: (objectUrl: string) => {
      if (useTiles.getState()[scope]?.objectUrl === objectUrl) {
        remove(scope);
      }
    },
    published: () => {
      if (
        attachment &&
        useTiles.getState()[scope]?.objectUrl === attachment.objectUrl
      ) {
        remove(scope, true);
      }
    },
    startUpload,
    startGif,
    startSticker: (sticker: ZephSticker) => {
      if (hasSpace(1)) {
        void begin({ sticker, objectUrl: sticker.path });
      }
    },
  };
}
