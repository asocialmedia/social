const routes = [
  /^\/api\/(?:notifications|gusts|communities|world(?:\/(?:bookmarks|page))?|bookmarks\/count|hackernews\/bookmarked)$/,
  /^\/api\/communities\/[\w-]+(?:\/(?:posts|members|chat|chat\/rooms\/[\w-]+\/messages))?$/,
  /^\/api\/users\/(?:username\/)?[\w.-]+(?:\/(?:posts|followers-list|following-list|external-activity))?$/,
  /^\/api\/posts\/(?!(?:latest|following|trending|for-you)$)[\w-]+(?:\/(?:comments|vote|bookmark))?$/,
  /^\/api\/messages\/conversations\/[\w-]+$/,
  /^\/api\/protocols\/bluesky\/(?:profile|interactions|post|following)$/,
];
export function offlinePage(url: URL, origin: string) {
  if (
    url.origin !== origin ||
    !routes.some((route) => route.test(url.pathname))
  ) {
    return null;
  }
  for (const key of url.searchParams.keys()) {
    if (/token|secret|invite|password|signature/i.test(key)) {
      return null;
    }
  }
  return url.href;
}
export function cacheableBody(text: string) {
  return (
    text.length > 0 &&
    text.length < 750_000 &&
    !/"(?:inviteCode|joinCode|privateKey|accessToken|refreshToken|masterKeyHash|encryptedPrivateKey|viewOnce|incognitoSessionId|expiresAt)"\s*:\s*(?!null|false)\S/i.test(
      text
    )
  );
}
export function validSnapshot(start: number, cutoff: number, now: number) {
  return start > cutoff && start <= now && now - start < 86_400_000;
}
