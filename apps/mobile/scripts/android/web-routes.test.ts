import { expect, test } from "bun:test";
import paths from "node:path";

import { authDeepLinkPath } from "../../src/features/auth/lib/auth-deep-link";
import { nativeNetworkPath } from "../../src/features/network/lib/network-paths";

function segments(file: string) {
  return file.split("/").filter((part) => !part.startsWith("("));
}
const screens = [
  ...new Bun.Glob("**/*.tsx").scanSync({
    cwd: paths.resolve(import.meta.dir, "../../src/app"),
  }),
].map((file) =>
  segments(file.replace(/\.tsx$/, ""))
    .filter((part) => part !== "index")
    .map((part) => (part.startsWith("[") ? "[^/]+" : part))
    .join("/")
);
const web = paths.resolve(import.meta.dir, "../../../web/src/app");
for (const file of new Bun.Glob("**/page.tsx").scanSync({ cwd: web })) {
  test(`web page resolves to a mounted native route ${file}`, () => {
    const path = `/${segments(file)
      .slice(0, -1)
      .map((part) => {
        if (part === "[index]") {
          return "0";
        }
        return part.startsWith("[") ? "example" : part;
      })
      .join("/")}`;
    const query =
      new Map([
        ["/communities/lemmy", "?community=Y29tbXVuaXR5"],
        ["/network/bluesky", "?uri=at://did:plc:alice/app.bsky.feed.post/123"],
        ["/network/bluesky/profile", "?actor=alice.test"],
        [
          "/network/mastodon",
          "?uri=https://mastodon.social/users/artist/statuses/42",
        ],
        [
          "/network/mastodon/profile",
          "?actor=https://mastodon.social/users/artist",
        ],
      ]).get(path) ?? "";
    const target =
      authDeepLinkPath(path + query) ?? nativeNetworkPath(path + query);
    expect(target).not.toBeNull();
    const route = target?.split("?")[0] ?? "";
    expect(
      screens.some((screen) => new RegExp(`^/${screen}$`).test(route))
    ).toBe(true);
  });
}
