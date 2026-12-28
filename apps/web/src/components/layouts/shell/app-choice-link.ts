import { profilePath } from "@/lib/users/profile-path";

export const ANDROID_PACKAGE = "cc.asocialmedia.mobile";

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
  if (
    !/^\/(?:posts\/.+|users\/[^/]+(?:\/(?:followers|following))?|a\/.+|messages(?:\/.+)?|hashtag\/.+|watch\/.+|network\/(?:bluesky(?:\/profile|\/following)?|mastodon(?:\/profile)?)|settings|gusts|discover|bookmarks|history|notifications|communities)?$/.test(
      path
    )
  ) {
    return null;
  }
  const query = new URLSearchParams();
  for (const key of [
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
  const fallback = encodeURIComponent(url.origin + url.pathname + suffix);
  return `intent://asocialmedia.cc/open-app${path}${suffix}#Intent;scheme=https;package=${ANDROID_PACKAGE};S.browser_fallback_url=${fallback};end`;
}
