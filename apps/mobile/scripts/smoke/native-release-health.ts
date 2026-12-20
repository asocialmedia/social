import { adb } from "./android";

const packageName = "cc.asocialmedia.mobile";

// Android reports the package update and exit timestamps in device-local time.
// Ignore historic builds and isolated WebView renderer exits.
export function releaseFailures(history: string, installedAt: string) {
  if (
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(installedAt) ||
    !history.includes("ACTIVITY MANAGER PROCESS EXIT INFO")
  ) {
    throw new Error("Cannot establish release exit history");
  }
  const failures = { crashes: 0, anrs: 0 };
  for (const entry of history.split(/ApplicationExitInfo #\d+:/)) {
    const timestamp = entry.match(/timestamp=(?<value>[\d-]+ [\d:]+)/)?.groups
      ?.value;
    if (
      !timestamp ||
      timestamp < installedAt ||
      !entry.includes(`process=${packageName} `)
    ) {
      continue;
    }
    const reason = entry.match(/\breason=(?<value>\d+)/)?.groups?.value;
    if (reason === "4" || reason === "5") {
      failures.crashes += 1;
    } else if (reason === "6") {
      failures.anrs += 1;
    }
  }
  return failures;
}

if (import.meta.main) {
  const [info, history, graphics, memory] = await Promise.all([
    adb("shell", "dumpsys", "package", packageName),
    adb("shell", "dumpsys", "activity", "exit-info", packageName),
    adb("shell", "dumpsys", "gfxinfo", packageName),
    adb("shell", "dumpsys", "meminfo", packageName),
  ]);
  const failures = releaseFailures(
    history,
    info.match(/lastUpdateTime=(?<value>[\d-]+ [\d:]+)/)?.groups?.value ?? ""
  );
  const frames = Number(
    graphics.match(/Total frames rendered: (?<value>\d+)/)?.groups?.value
  );
  const janky = Number(
    graphics.match(/Janky frames: (?<value>\d+)/)?.groups?.value
  );
  const pssKiB = Number(
    memory.match(/TOTAL PSS:\s+(?<value>\d+)/)?.groups?.value
  );
  if (!frames || !Number.isFinite(janky) || !pssKiB) {
    throw new Error(
      "Exercise the foreground app before collecting release health"
    );
  }
  console.log(JSON.stringify({ ...failures, frames, janky, pssKiB }));
  if (failures.crashes || failures.anrs) {
    process.exitCode = 1;
  }
}
