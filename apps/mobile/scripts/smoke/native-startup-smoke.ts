import { adb, dumpHierarchy } from "./android";

// Cold start the installed release without clearing the session or saved route.
const packageName = process.env.ASM_SMOKE_PACKAGE ?? "cc.asocialmedia.mobile";
const activity = `${packageName}/cc.asocialmedia.mobile.MainActivity`;
const dumpPath = `/data/local/tmp/asm-startup-${process.pid}.xml`;

await adb("shell", "am", "force-stop", packageName);
const launch = await adb("shell", "am", "start", "-W", "-n", activity);
if (!launch.includes("Status: ok")) {
  throw new Error(`Android could not launch the release: ${launch}`);
}

// Android can report success before the first gesture root attaches and crashes.
async function hasAppControls() {
  const result = await dumpHierarchy(dumpPath);
  try {
    await adb("shell", "pidof", packageName);
  } catch (error) {
    throw new Error(
      `No running ${packageName} process. Check Android crash logs.`,
      { cause: error }
    );
  }
  if (!result.includes("dumped to:")) {
    return false;
  }
  const xml = await adb("shell", "cat", dumpPath);
  if (xml.includes("Something went wrong")) {
    throw new Error("The app entered its error boundary during launch");
  }
  return xml
    .split("<node ")
    .some(
      (node) =>
        node.includes(`package="${packageName}"`) &&
        node.includes('clickable="true"') &&
        node.includes('enabled="true"')
    );
}

try {
  const deadline = Date.now() + 20_000;
  // oxlint-disable-next-line no-await-in-loop -- Wait for the splash screen to give way to the restored route.
  while (!(await hasAppControls())) {
    if (Date.now() >= deadline) {
      throw new Error("No interactive screen after cold start");
    }
  }
  const firstFrame = launch.match(/^TotalTime:\s*(?<ms>\d+)/m)?.groups?.ms;
  console.log("PASS Android cold start");
  if (firstFrame) {
    console.log(`Time to initial display: ${firstFrame} ms`);
  }
} finally {
  await adb("shell", "rm", "-f", dumpPath);
}
