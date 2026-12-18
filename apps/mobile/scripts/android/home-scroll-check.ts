import { execFileSync } from "node:child_process";

const app = "cc.asocialmedia.mobile";
export function frameStats(output: string) {
  const total = Number(
    /Total frames rendered:\s*(?<count>\d+)/.exec(output)?.groups?.count
  );
  const janky = Number(
    /Janky frames:\s*(?<count>\d+)/.exec(output)?.groups?.count
  );
  const p95 = Number(
    /95th percentile:\s*(?<count>\d+)ms/.exec(output)?.groups?.count
  );
  if (
    !total ||
    !Number.isFinite(janky) ||
    !Number.isFinite(p95) ||
    janky > total
  ) {
    throw new Error("Missing or invalid frame statistics");
  }
  return {
    total,
    janky,
    percent: Math.round((1000 * janky) / total) / 10,
    p95,
  };
}
export function frameCauses(output: string) {
  const counter = (label: string) => {
    const line = output.split("\n").find((entry) => entry.startsWith(label));
    const count = line ? Number(line.slice(label.length).trim()) : undefined;
    return Number.isSafeInteger(count) ? count : undefined;
  };
  return {
    slowDraw: counter("Number Slow issue draw commands:"),
    slowUi: counter("Number Slow UI thread:"),
    slowUploads: counter("Number Slow bitmap uploads:"),
  };
}

export function frameTail(output: string) {
  const p99 = /99th percentile:\s*(?<count>\d+)ms/.exec(output)?.groups?.count;
  const misses = /Number Missed Vsync:\s*(?<count>\d+)/.exec(output)?.groups
    ?.count;
  return {
    p99: p99 === undefined ? undefined : Number(p99),
    missedVsync: misses === undefined ? undefined : Number(misses),
  };
}

export function runHomeCheck(serial: string) {
  if (!serial || !/^emulator-\d+$/.test(serial)) {
    throw new Error("Specify an emulator serial");
  }
  const shell = (...args: string[]) =>
    execFileSync("adb", ["-s", serial, "shell", ...args], {
      encoding: "utf-8",
      timeout: 30_000,
    }).trim();
  const foreground = () => {
    if (
      !shell("dumpsys", "window")
        .split("\n")
        .some((line) => line.includes("mCurrentFocus") && line.includes(app))
    ) {
      throw new Error("App is not foreground");
    }
    return shell("pidof", app);
  };
  const size = [
    ...shell("wm", "size").matchAll(/(?<width>\d+)x(?<height>\d+)/g),
  ].at(-1);
  if (!size) {
    throw new Error("Unknown display dimensions");
  }
  const x = String(Math.round(Number(size.groups?.width) * 0.48));
  const y = (ratio: number) =>
    String(Math.round(Number(size.groups?.height) * ratio));
  const pid = foreground();
  shell("dumpsys", "gfxinfo", app, "reset");
  for (let i = 0; i < 8; i += 1) {
    if (foreground() !== pid) {
      throw new Error("App restarted during scrolling");
    }
    shell("input", "swipe", x, y(0.71), x, y(0.26), "345");
    Bun.sleepSync(450);
  }
  Bun.sleepSync(1000);
  if (foreground() !== pid) {
    throw new Error("App restarted after scrolling");
  }
  const output = shell("dumpsys", "gfxinfo", app);
  return {
    ...frameStats(output),
    ...frameCauses(output),
    ...frameTail(output),
  };
}
if (import.meta.main) {
  console.log(runHomeCheck(Bun.argv[2]));
}
