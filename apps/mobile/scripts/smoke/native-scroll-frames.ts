import { adb } from "./android";

export function parseFrameStats(output: string) {
  function read(pattern: RegExp) {
    const matches = [...output.matchAll(pattern)];
    if (matches.length !== 1) {
      throw new Error("Expected one foreground renderer with frame statistics");
    }
    return Number(matches[0].groups?.value);
  }
  const frames = read(/^Total frames rendered:\s*(?<value>\d+)/gm);
  const janky = read(/^Janky frames:\s*(?<value>\d+)/gm);
  if (!frames || janky > frames) {
    throw new Error("No usable frames in sample");
  }
  return {
    frames,
    janky,
    percent: Number(((100 * janky) / frames).toFixed(2)),
    p50Ms: read(/^50th percentile:\s*(?<value>\d+)ms/gm),
    p95Ms: read(/^95th percentile:\s*(?<value>\d+)ms/gm),
    p99Ms: read(/^99th percentile:\s*(?<value>\d+)ms/gm),
  };
}

async function benchmark() {
  const app = process.env.ASM_SMOKE_PACKAGE ?? "cc.asocialmedia.mobile";
  if (
    !/^cc\.asocialmedia\.mobile(?:\.latency)?$/.test(app) ||
    !process.env.ANDROID_SERIAL
  ) {
    throw new Error("Select a device with ANDROID_SERIAL and a supported app");
  }
  async function checkFocus() {
    const windows = await adb("shell", "dumpsys", "window");
    if (
      !windows
        .split("\n")
        .some(
          (line) => line.includes("mCurrentFocus=") && line.includes(` ${app}/`)
        )
    ) {
      throw new Error("Open the target scrollable screen before benchmarking");
    }
  }
  const sizes = await adb("shell", "wm", "size");
  const size = [...sizes.matchAll(/size: (?<width>\d+)x(?<height>\d+)/g)].at(
    -1
  );
  if (!size || Number(size.groups?.width) >= Number(size.groups?.height)) {
    throw new Error("Expected a portrait display");
  }
  const x = String(Math.round(Number(size.groups?.width) / 2));
  const top = String(Math.round(Number(size.groups?.height) * 0.32));
  const bottom = String(Math.round(Number(size.groups?.height) * 0.68));
  await checkFocus();
  const stats = ["shell", "dumpsys", "gfxinfo", app];
  await adb(...stats, "reset");
  // Scroll toward older rows first in an inverted conversation.
  const inverted = process.argv.includes("--inverted");
  const positions = inverted ? [top, bottom] : [bottom, top];
  async function swipe(index: number) {
    await checkFocus();
    await adb(
      "shell",
      "input",
      "swipe",
      x,
      positions[index],
      x,
      positions[1 - index],
      "380"
    );
    await Bun.sleep(700);
  }
  for (const index of [0, 1, 0, 1]) {
    // oxlint-disable-next-line no-await-in-loop -- Each drag must settle before reversing direction.
    await swipe(index);
  }
  await checkFocus();
  console.log(
    JSON.stringify({ app, inverted, ...parseFrameStats(await adb(...stats)) })
  );
}

if (import.meta.main) {
  await benchmark();
}
