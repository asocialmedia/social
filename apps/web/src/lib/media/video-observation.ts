// Only the early master carries this marker. A complete single-level video
// must never cause background polls.
export const provisionalMaster = "cc.asocialmedia.processing";

export function watchMasterRevision(
  video: HTMLVideoElement,
  src: string,
  reload: () => void
) {
  let attempts = 0;
  let next = 0;
  let pending = false;
  const controller = new AbortController();
  const check = async () => {
    if (
      pending ||
      video.currentTime > 0.25 ||
      video.paused ||
      attempts >= 6 ||
      Date.now() < next
    ) {
      return;
    }
    pending = true;
    attempts += 1;
    next = Date.now() + Math.min(60_000, 5000 * 2 ** (attempts - 1));
    try {
      const response = await fetch(src, {
        cache: "no-cache",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]),
      });
      if (!response.ok) {
        return;
      }
      const playlist = await response.text();
      if (
        !controller.signal.aborted &&
        !video.paused &&
        video.currentTime < 1 &&
        playlist.startsWith("#EXTM3U") &&
        !playlist.includes(provisionalMaster) &&
        playlist.includes("#EXT-X-STREAM-INF:")
      ) {
        stop();
        reload();
      }
    } catch {
      // Keep playing the current generation on transient failures.
    } finally {
      pending = false;
    }
  };
  function stop() {
    controller.abort();
    video.removeEventListener("seeking", check);
  }
  video.addEventListener("seeking", check);
  return stop;
}

export function observeVideo(
  video: HTMLVideoElement,
  surface: "viewer" | "inline"
) {
  let started: number | undefined;
  let first: number | undefined;
  let stalled: number | undefined;
  let stalls = 0;
  let waitingMs = 0;
  let reported = false;
  let aborted = 0;
  let frame: number | undefined;
  const cancelFrame = () => {
    if (frame !== undefined) {
      video.cancelVideoFrameCallback?.(frame);
      frame = undefined;
    }
  };
  const sampleFrame = () => {
    if (frame !== undefined || !video.requestVideoFrameCallback) {
      return;
    }
    frame = video.requestVideoFrameCallback(() => {
      frame = undefined;
      if (!video.paused && !reported) {
        first ??= performance.now();
        resume();
      }
    });
  };
  const begin = () => {
    started ??= performance.now();
    if (first === undefined) {
      sampleFrame();
    }
  };
  const resume = () => {
    if (stalled !== undefined) {
      waitingMs += performance.now() - stalled;
      stalled = undefined;
    }
  };
  const playing = () => {
    begin();
    first ??= performance.now();
    resume();
  };
  const wait = () => {
    if (
      first !== undefined &&
      !video.paused &&
      !video.seeking &&
      stalled === undefined
    ) {
      stalls += 1;
      stalled = performance.now();
      sampleFrame();
    }
  };
  const report = () => {
    if (
      reported ||
      started === undefined ||
      typeof navigator === "undefined" ||
      !navigator.sendBeacon
    ) {
      return;
    }
    reported = true;
    cancelFrame();
    resume();
    const quality = video.getVideoPlaybackQuality?.();
    const payload = {
      surface,
      startupMs: first === undefined ? null : Math.round(first - started),
      stalls,
      waitingMs: Math.round(waitingMs),
      aborted,
      frames: quality?.totalVideoFrames ?? 0,
      dropped: quality?.droppedVideoFrames ?? 0,
    };
    try {
      navigator.sendBeacon("/api/media/playback", JSON.stringify(payload));
    } catch {
      // Reporting never interferes with playback.
    }
  };
  const handlers = {
    play: begin,
    playing,
    waiting: wait,
    seeking: resume,
    pause: resume,
    ended: report,
  };
  for (const [event, fn] of Object.entries(handlers)) {
    video.addEventListener(event, fn);
  }
  window.addEventListener("pagehide", report);
  return {
    aborted: () => {
      aborted += 1;
    },
    stop: () => {
      for (const [event, fn] of Object.entries(handlers)) {
        video.removeEventListener(event, fn);
      }
      cancelFrame();
      window.removeEventListener("pagehide", report);
      report();
    },
  };
}
