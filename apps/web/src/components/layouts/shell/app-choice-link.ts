import { lemmyTarget } from "@asm/protocols/contracts";

import { profilePath } from "@/lib/users/profile-path";

export const ANDROID_PACKAGE = "cc.asocialmedia.mobile";
const playStore = encodeURIComponent(
  `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`
);

export function appChoiceLink(url: URL) {
  if (
    url.origin !== "https://asocialmedia.cc" ||
    /[;\\]|%3b/i.test(url.pathname)
  ) {
    return null;
  }
  let path = url.pathname.replace(/\/$/, "") || "/";
  const profile =
    /^\/(?<name>[a-zA-Z0-9_]+)(?:\/(?:followers|following))?$/.exec(path)
      ?.groups?.name;
  if (profile && profilePath(profile) === `/${profile}`) {
    path = `/users${path}`;
  }
  const isLemmy = path === "/communities/lemmy";
  if (
    !isLemmy &&
    !/^\/(?:posts\/.+|users\/[^/]+(?:\/(?:followers|following))?|a\/.+|messages(?:\/.+)?|hashtag\/.+|watch\/.+|network\/(?:bluesky(?:\/profile|\/following)?|mastodon(?:\/profile)?)|settings|gusts|discover|bookmarks|history|notifications|communities)?$/.test(
      path
    )
  ) {
    return null;
  }
  const query = new URLSearchParams();
  if (isLemmy) {
    const target = lemmyTarget(url.searchParams);
    if (!target) {
      return null;
    }
    query.set(target.kind, target.ref);
  }
  for (const key of isLemmy
    ? []
    : [
        "uri",
        "actor",
        "media",
        "mediaId",
        "tab",
        "c",
        "id",
        "message",
        "caseId",
        "requests",
        "comment",
        "commentId",
      ]) {
    const value = url.searchParams.get(key);
    if (value) {
      query.set(key, value);
    }
  }
  const suffix = query.size ? `?${query.toString()}` : "";
  // An explicit tap uses the app scheme even when Android opens HTTPS links in the browser.
  // Keep the authority empty so the complete route stays in the pathname.
  return `intent://${path}${suffix}#Intent;scheme=asocialmedia;package=${ANDROID_PACKAGE};S.browser_fallback_url=${playStore};end`;
}
