// Fullscreen viewers supply their own navigation and post controls.
export function isPostMediaRoute(
  pathname: string,
  params: Pick<URLSearchParams, "has">
) {
  if (/^\/network\/(?:bluesky|mastodon)\/?$/u.test(pathname)) {
    return params.has("media");
  }
  return /^\/(?:a\/[^/]+\/)?posts\/[^/]+\/media\/\d+\/?$/u.test(pathname);
}
