import { inspectVideoContainer, videoTransferPlan } from "@asm/media";
import { File } from "expo-file-system";

import { AbortError } from "./retry";
import type { UploadSource } from "./upload-client";

export async function prepareVideo(
  source: UploadSource,
  signal: AbortSignal | undefined,
  progress: (percent: number) => void
) {
  const plan = videoTransferPlan(
    source.size,
    (source.durationMs ?? 0) / 1000,
    source.width ?? 0,
    source.height ?? 0
  );
  if (!plan) {
    return null;
  }
  if (signal?.aborted) {
    throw new AbortError();
  }
  const handle = new File(source.uri).open();
  try {
    const safe = await inspectVideoContainer(source.size, (offset, length) => {
      if (signal?.aborted) {
        throw new AbortError();
      }
      handle.offset = offset;
      return handle.readBytes(length);
    });
    if (!safe) {
      return null;
    }
  } finally {
    handle.close();
  }
  const { Video, getVideoMetaData } = await import("react-native-compressor");
  if (signal?.aborted) {
    throw new AbortError();
  }
  let id: string | undefined;
  const cancel = () => {
    if (id) {
      Video.cancelCompression(id);
    }
  };
  let temporary: File | undefined;
  const dispose = () => {
    if (temporary?.exists) {
      temporary.delete();
    }
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const uri = await Video.compress(
      source.uri,
      {
        compressionMethod: "manual",
        maxSize: Math.max(plan.width, plan.height),
        bitrate: plan.bitrate,
        minimumFileSizeForCompress: 0,
        preserveMetadata: false,
        getCancellationId: (value) => {
          id = value;
        },
      },
      (fraction) => progress(Math.round(fraction * 100))
    );
    const result = new File(uri);
    if (result.uri === new File(source.uri).uri) {
      return null;
    }
    temporary = result;
    if (signal?.aborted || !result.size || result.size >= source.size * 0.95) {
      return null;
    }
    const metadata = await getVideoMetaData(uri);
    if (!metadata.width || !metadata.height) {
      return null;
    }
    const prepared = {
      ...source,
      uri,
      size: result.size,
      mimeType: "video/mp4",
      name: `${source.name.replace(/\.[^.]+$/, "")}.mp4`,
      width: metadata.width,
      height: metadata.height,
    };
    temporary = undefined;
    return {
      source: prepared,
      dispose: () => {
        if (result.exists) {
          result.delete();
        }
      },
    };
  } finally {
    signal?.removeEventListener("abort", cancel);
    dispose();
  }
}
