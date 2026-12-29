import type Hls from "hls.js";

// Prefer MSE playback when available: some browsers advertise native HLS without reliable stream support.
export function hlsPlaybackMode(
  hlsJsSupported: boolean,
  nativeSupported: boolean
) {
  if (hlsJsSupported) {
    return "hls.js";
  }
  return nativeSupported ? "native" : "unsupported";
}

export function playbackUpgrade(
  state: { hls?: boolean; progressive?: boolean },
  retriedMp4: boolean
) {
  if (state.hls === true) {
    return "hls";
  }
  if (!retriedMp4 && state.progressive === true) {
    return "mp4";
  }
  return null;
}

// Only probe a stalled, playing native upload. Never poll healthy videos,
// paused tabs or third-party sources. A probe does not pull original bytes.
export function watchProgressiveStall(
  video: HTMLVideoElement,
  src: string,
  upgrade: (kind: "mp4" | "hls") => void
) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let retriedMp4 = false;
  let attempts = 0;
  const stalled = () =>
    !signal.aborted && !video.paused && !video.ended && video.readyState < 3;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const schedule = () => {
    if (timer || pending || attempts >= 9 || !stalled()) {
      return;
    }
    timer = setTimeout(probe, Math.min(3000 * 2 ** attempts, 30_000));
  };
  async function probe() {
    clear();
    if (!stalled()) {
      return;
    }
    attempts += 1;
    pending = true;
    try {
      const url = new URL(src, location.origin);
      url.searchParams.set("availability", "1");
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      });
      if (!response.ok) {
        return;
      }
      const kind = playbackUpgrade(await response.json(), retriedMp4);
      if (!kind || !stalled()) {
        return;
      }
      if (kind === "hls") {
        controller.abort();
      } else {
        retriedMp4 = true;
      }
      upgrade(kind);
    } catch {
      // A transient probe failure leaves the active decoder untouched.
    } finally {
      pending = false;
      schedule();
    }
  }
  for (const event of ["play", "waiting", "stalled"]) {
    video.addEventListener(event, schedule, { signal });
  }
  for (const event of ["playing", "pause", "ended", "canplay"]) {
    video.addEventListener(event, clear, { signal });
  }
  schedule();
  return () => {
    clear();
    controller.abort();
  };
}

// MediaSource can stop requesting fragments at an empty buffer without a fatal
// decoder error. Only abandon a local playlist after a full interval with no
// playback progress. Native pause, seek and teardown cancel the pending check.
export function watchAdaptiveStall(
  video: HTMLVideoElement,
  recover: () => void,
  delay = 4500,
  retry?: () => boolean
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retried = false;
  // Chromium can keep currentTime fixed at a waiting event even as the
  // compositor presents frames. Only retry a decoder that actually stopped.
  const presented = () => {
    const quality = video.getVideoPlaybackQuality?.();
    return quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
  };
  const playing = () => {
    retried = false;
    clear();
  };
  const active = () => !video.paused && !video.ended && !video.seeking;
  const clear = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const bufferedThrough = () => {
    for (let i = 0; i < (video.buffered?.length ?? 0); i += 1) {
      if (
        video.buffered.start(i) <= video.currentTime + 0.1 &&
        video.buffered.end(i) >= video.currentTime
      ) {
        return video.buffered.end(i);
      }
    }
    return 0;
  };
  function check() {
    if (timer !== undefined || !active()) {
      return;
    }
    const position = video.currentTime;
    const end = bufferedThrough();
    const frames = presented();
    timer = setTimeout(() => {
      timer = undefined;
      if (!active()) {
        return;
      }
      if (
        video.readyState >= 3 ||
        presented() > frames ||
        Math.abs(position - video.currentTime) >= 0.05
      ) {
        retried = false;
        if (video.readyState < 3) {
          check();
        }
        return;
      }
      if (bufferedThrough() <= end + 0.05) {
        if (!retried && retry?.()) {
          retried = true;
          check();
          return;
        }
        stop();
        recover();
      } else {
        check();
      }
    }, delay);
  }
  const events = {
    waiting: check,
    stalled: check,
    play: check,
    seeked: check,
    playing,
    ended: clear,
    pause: clear,
    seeking: clear,
  };
  function stop() {
    clear();
    for (const [name, fn] of Object.entries(events)) {
      video.removeEventListener(name, fn);
    }
  }
  for (const [name, fn] of Object.entries(events)) {
    video.addEventListener(name, fn);
  }
  if (video.readyState < 3) {
    check();
  }
  return stop;
}

// A cache hit can make the first fragment appear to have unlimited bandwidth.
// Hold the first rendition across multiple requests, then hand selection back
// to ABR as soon as the decoder has a contiguous buffer.
export function guardAdaptiveRamp(
  player: { loadLevel: number },
  video: Pick<HTMLVideoElement, "buffered" | "currentTime">,
  duration: number
) {
  if (player.loadLevel !== 0 || !(duration > 0)) {
    return;
  }
  const ranges = video.buffered;
  for (let i = 0; i < ranges.length; i += 1) {
    const end = ranges.end(i);
    if (
      ranges.start(i) <= video.currentTime + 0.1 &&
      end - video.currentTime >= Math.min(5, 2.5 * duration)
    ) {
      player.loadLevel = -1;
      return;
    }
  }
}

export function retryAdaptiveSegment(
  player:
    | {
        levels: unknown[];
        stopLoad: () => void;
        loadLevel: number;
        startLoad: (position: number, skipSeek: boolean) => void;
      }
    | undefined,
  position: number
) {
  if (!player?.levels.length) {
    return false;
  }
  try {
    player.stopLoad();
    player.loadLevel = 0;
    player.startLoad(position, true);
    return true;
  } catch {
    return false;
  }
}

// A single high rendition can exhaust the whole buffer while the loader waits
// for the origin. Give the smaller segment time to arrive before playback stops.
export function segmentBudgetMs(duration: number, bufferSeconds: number) {
  return (
    1000 * Math.max(duration * 1.25, Math.min(duration * 3, bufferSeconds / 2))
  );
}

export function protectAdaptiveDownloads(
  player: Hls,
  events: typeof Hls.Events,
  video: HTMLVideoElement,
  onAbort: () => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: object | undefined;
  const clear = () => {
    clearTimeout(timer);
    current = undefined;
  };
  player.on(events.DESTROYING, clear);
  player.on(events.MANIFEST_LOADING, clear);
  player.on(events.FRAG_LOAD_EMERGENCY_ABORTED, clear);
  player.on(events.FRAG_LOADED, (_event, { frag }) => {
    if (current === frag) {
      clear();
    }
  });
  player.on(events.FRAG_LOADING, (_event, { frag }) => {
    if (frag.type !== "main") {
      return;
    }
    clear();
    if (frag.level <= 0 || frag.sn === "initSegment" || !(frag.duration > 0)) {
      return;
    }
    current = frag;
    const budget = segmentBudgetMs(
      frag.duration,
      frag.start - video.currentTime
    );
    timer = setTimeout(() => {
      if (
        current !== frag ||
        video.paused ||
        video.ended ||
        video.seeking ||
        !frag.loader ||
        frag.stats.aborted
      ) {
        return;
      }
      clear();
      if (retryAdaptiveSegment(player, video.currentTime)) {
        const baseline = player.levels[0]?.bitrate;
        if (baseline > 0) {
          player.bandwidthEstimate = baseline;
        }
        onAbort();
      }
    }, budget);
  });
}
