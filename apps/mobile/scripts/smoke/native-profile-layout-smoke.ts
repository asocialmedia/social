import { mkdir } from "node:fs/promises";

// Usage: bun apps/mobile/scripts/smoke/native-profile-layout-smoke.ts <username>
// Checks the installed release profile without following, editing, or sending a share.
import { profileShareUrl } from "../../src/features/network/lib/network-paths";
import { adb, parseUiNodes as nodes } from "./android";

const username = process.argv.at(2);
if (!username || !/^[\w.-]+$/.test(username)) {
  throw new Error("Pass the username of a profile to inspect");
}
const artifacts = "/tmp/asm-profile-layout-smoke";
await mkdir(artifacts, { recursive: true });

async function snapshot(name: string) {
  const remote = "/sdcard/asm-profile-layout.xml";
  await adb("shell", "rm", "-f", remote);
  await adb("shell", "uiautomator", "dump", remote);
  const xml = await adb("shell", "cat", remote);
  await Bun.write(`${artifacts}/${name}.xml`, xml);
  await adb("shell", "screencap", "-p", "/sdcard/asm-profile-layout.png");
  await adb(
    "pull",
    "/sdcard/asm-profile-layout.png",
    `${artifacts}/${name}.png`
  );
  return nodes(xml);
}

await adb(
  "shell",
  "am",
  "start",
  "-W",
  "-a",
  "android.intent.action.VIEW",
  "-d",
  `asocialmedia://users/${username}`,
  "-n",
  "cc.asocialmedia.mobile/.MainActivity"
);
await Bun.sleep(2000);
const profile = await snapshot("profile");
const find = (label: string) => {
  const node = profile.find((entry) => entry.label === label);
  if (!node || node.bounds.length !== 4) {
    throw new Error(`Profile control missing: ${label}`);
  }
  return node;
};
const back = find("Go back");
const search = find("Search");
const share = find("Share profile");
const settings = find("Settings");
if (profile.filter((node) => node.label === "Share profile").length !== 1) {
  throw new Error("The profile must have exactly one share control");
}
if (!(
  back.bounds[2] < search.bounds[0] &&
  search.bounds[2] <= share.bounds[0] &&
  share.bounds[2] <= settings.bounds[0]
)) {
  throw new Error(
    "Top controls must be ordered back, search, share, settings without overlap"
  );
}
if (
  Math.abs(search.bounds[1] - settings.bounds[1]) > 2 ||
  search.bounds[1] !== share.bounds[1]
) {
  throw new Error("The action pill icons must share one horizontal row");
}
const action = profile.find((node) =>
  ["Edit profile", "Follow", "Unfollow"].includes(node.label)
);
const handle = profile.find((node) => node.text === `@${username}`);
if (!action || !handle || action.bounds[1] >= handle.bounds[3]) {
  throw new Error(
    "Edit/follow must align with the identity above the end of the handle"
  );
}
const socials = profile.filter((node) =>
  /^(?:Website|GitHub|LinkedIn|Twitter \/ X|Reddit):/.test(node.label)
);
if (
  socials.some(
    (social) =>
      social.bounds[3] > action.bounds[1] ||
      social.bounds[0] <= handle.bounds[0]
  )
) {
  throw new Error(
    "Social links must sit to the right of the avatar and above the identity actions"
  );
}
async function tap(node: ReturnType<typeof find>) {
  await adb(
    "shell",
    "input",
    "tap",
    String(Math.round((node.bounds[0] + node.bounds[2]) / 2)),
    String(Math.round((node.bounds[1] + node.bounds[3]) / 2))
  );
  await Bun.sleep(600);
}
await tap(search);
const searchScreen = await snapshot("search");
const searchInput = searchScreen.find(
  (node) => node.label === "Search" && node.text.startsWith("Search")
);
const closeSearch = searchScreen.find((node) => node.label === "Close");
if (!searchInput || !closeSearch) {
  throw new Error("Search did not open");
}
await tap(closeSearch);
await Bun.sleep(400);
await tap(share);
const shareScreen = await snapshot("share");
const expectedUrl = profileShareUrl({ username });
for (const label of [
  "Share Profile",
  expectedUrl,
  "Copy link",
  "More apps…",
  "QR code",
  "Social",
]) {
  if (
    !shareScreen.some((node) => node.text === label || node.label === label)
  ) {
    throw new Error(`Missing profile share control: ${label}`);
  }
}
if (
  shareScreen.some(
    (node) => node.label === "Messages" || node.text === "Post link"
  )
) {
  throw new Error("Profile sharing exposed post-only actions");
}
const qrTab = shareScreen.find((node) => node.text === "QR code");
if (!qrTab) {
  throw new Error("Missing QR tab");
}
await tap(qrTab);
const qr = await snapshot("profile-qr");
if (!qr.some((node) => node.text === "Scan to open this profile")) {
  throw new Error("The QR code tab must target the viewed profile");
}
await adb("shell", "input", "keyevent", "4");
await Bun.sleep(600);
await tap(settings);
const settingsScreen = await snapshot("settings");
if (!settingsScreen.some((node) => node.text === "Search settings")) {
  throw new Error("The gear must open Settings");
}
await adb("shell", "input", "keyevent", "4");
console.log(
  `Passed profile layout, ${socials.length} social links, search, share URL, and Settings. Artifacts: ${artifacts}`
);
