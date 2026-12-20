import { expect, test } from "bun:test";

import { releaseFailures } from "./native-release-health";

test("release health ignores old builds, WebView processes and system kills", () => {
  const history = `ACTIVITY MANAGER PROCESS EXIT INFO\n${[4, 5, 6, 13, 4, 6]
    .map(
      (reason, index) =>
        `ApplicationExitInfo #${index}: timestamp=2026-12-20 10:00:0${index}.123
       process=cc.asocialmedia.mobile${index === 5 ? ":webview" : ""} reason=${reason}`
    )
    .join("\n")}`;
  expect(releaseFailures(history, "2026-12-20 10:00:01")).toEqual({
    crashes: 2,
    anrs: 1,
  });
  expect(() => releaseFailures("", "")).toThrow();
});
