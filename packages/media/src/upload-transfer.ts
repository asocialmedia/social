// A small image can be ready before a normal polling interval elapses.
// Bound the extra work for videos, background watches and congested queues.
export function uploadStatusDelay(waitIndex: number, steadyMs: number) {
  if (waitIndex === 0) {
    return Math.min(500, steadyMs);
  }
  if (waitIndex === 1) {
    return Math.min(750, steadyMs);
  }
  return steadyMs;
}

// The target caps the longer edge. Avoid re-encoding efficient or short clips.
export function videoTransferPlan(
  size: number,
  durationSeconds: number,
  width: number,
  height: number
) {
  if (
    ![size, durationSeconds, width, height].every(
      (n) => Number.isFinite(n) && n > 0
    ) ||
    size < 16 * 1024 ** 2
  ) {
    return null;
  }
  const scale = Math.min(
    1,
    1920 / Math.max(width, height),
    1080 / Math.min(width, height)
  );
  const even = (value: number) =>
    Math.max(2, Math.floor((value * scale) / 2) * 2);
  const bitrate = Math.max(
    1_500_000,
    Math.round((5_000_000 * scale * scale * width * height) / (1920 * 1080))
  );
  if (((bitrate + 192_000) * durationSeconds) / 8 > size * 0.8) {
    return null;
  }
  return { bitrate, height: even(height), width: even(width) };
}

// Keep a rolling window. A slow or retried part reduces pressure immediately.
// Only increase parallelism again after two healthy completions.
export async function transferParts(
  count: number,
  send: (index: number, backoff: () => void) => Promise<void>,
  now: () => number = Date.now
) {
  let parallel = 2;
  let healthy = 0;
  let cursor = 0;
  let active = 0;
  let stopped = false;
  const reduce = () => {
    parallel = Math.max(1, parallel - 1);
    healthy = 0;
  };
  const run = async (): Promise<void> => {
    while (!stopped && active < parallel && cursor < count) {
      const index = cursor;
      cursor += 1;
      active += 1;
      const start = now();
      let retried = false;
      try {
        // oxlint-disable-next-line no-await-in-loop -- each slot owns one transfer until it settles
        await send(index, () => {
          retried = true;
          reduce();
        });
      } catch (error) {
        stopped = true;
        throw error;
      } finally {
        active -= 1;
      }
      const elapsed = now() - start;
      if (!retried && elapsed > 20_000) {
        reduce();
      } else if (
        !retried &&
        elapsed < 5000 &&
        (healthy += 1) >= 2 &&
        parallel < 3
      ) {
        healthy = 0;
        parallel += 1;
        // oxlint-disable-next-line no-await-in-loop -- the new slot and current slot drain the remaining work together
        await Promise.all([run(), run()]);
        return;
      }
    }
  };
  await Promise.all([run(), run()]);
}

// A multi-video draft shares one codec slot. Network transfers continue independently.
let encoderAvailable = Promise.resolve();
export function withVideoEncoder<T>(encode: () => Promise<T> | T) {
  const result = encoderAvailable.then(encode);
  encoderAvailable = waitForEncoder(result);
  return result;
}

async function waitForEncoder(result: Promise<unknown>) {
  try {
    await result;
  } catch {
    // The caller handles its own failure. Let the next encode proceed.
  }
}
