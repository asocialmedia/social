import { inspectVideoContainer, videoTransferPlan } from "@asm/media";

// Use origin-private storage so a large encode never requires a second
// file-sized allocation. The composer retains the original for preview/retry.
export async function prepareVideo(
  file: File,
  signal: AbortSignal | undefined,
  progress: (percent: number) => void
) {
  if (typeof VideoEncoder === "undefined" || !navigator.storage?.getDirectory) {
    return null;
  }
  const {
    Input,
    BlobSource,
    ALL_FORMATS,
    Conversion,
    Output,
    Mp4OutputFormat,
    StreamTarget,
  } = await import("mediabunny");
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  const name = `asm-${crypto.randomUUID()}.mp4`;
  let directory: FileSystemDirectoryHandle | undefined;
  let writer: FileSystemWritableFileStream | undefined;
  let retained = false;
  let releaseOutput: (() => Promise<void>) | undefined;
  const dispose = async () => {
    await directory?.removeEntry(name).catch(() => null);
  };
  try {
    const tracks = await input.getVideoTracks();
    const [video] = tracks;
    if (!video || tracks.length !== 1 || (await video.hasHighDynamicRange())) {
      return null;
    }
    const plan = videoTransferPlan(
      file.size,
      await input.computeDuration(),
      await video.getDisplayWidth(),
      await video.getDisplayHeight()
    );
    if (!plan || signal?.aborted) {
      return null;
    }
    const safe = await inspectVideoContainer(
      file.size,
      async (offset, length) => {
        if (signal?.aborted) {
          throw new DOMException("Cancelled", "AbortError");
        }
        return new Uint8Array(
          await file.slice(offset, offset + length).arrayBuffer()
        );
      }
    );
    if (!safe || signal?.aborted) {
      return null;
    }
    directory = await navigator.storage.getDirectory();
    const handle = await directory.getFileHandle(name, { create: true });
    writer = await handle.createWritable();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: false }),
      target: new StreamTarget(writer, { chunked: true, chunkSize: 2 ** 20 }),
    });
    // Conversion can reject before its output finishes closing the file.
    // Wait for the stream lock before unlinking a cancelled encode.
    releaseOutput = async () => {
      if (output.state !== "finalized") {
        await output.cancel();
      }
    };
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "all",
      showWarnings: false,
      video: {
        ...plan,
        fit: "contain",
        codec: "avc",
        hardwareAcceleration: "no-preference",
        forceTranscode: true,
        allowRotationMetadata: false,
      },
    });
    if (
      !conversion.isValid ||
      conversion.discardedTracks.length ||
      signal?.aborted
    ) {
      return null;
    }
    const cancel = () => {
      void conversion.cancel().catch(() => null);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      conversion.onProgress = (fraction) =>
        progress(Math.round(fraction * 100));
      await conversion.execute();
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
    const result = await handle.getFile();
    if (!result.size || result.size >= file.size * 0.95) {
      return null;
    }
    const prepared = new File(
      [result],
      `${file.name.replace(/\.[^.]+$/, "")}.mp4`,
      { type: "video/mp4" }
    );
    retained = true;
    return { file: prepared, dispose, width: plan.width, height: plan.height };
  } finally {
    input.dispose();
    if (!retained) {
      await releaseOutput?.().catch(() => null);
      await writer?.abort().catch(() => null);
      await dispose();
    }
  }
}
