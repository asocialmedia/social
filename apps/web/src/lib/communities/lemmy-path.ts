export function lemmyPath(kind: "community" | "post", ref: string) {
  return `/communities/lemmy?${new URLSearchParams({ [kind]: ref })}`;
}

export function lemmyTarget(params: Pick<URLSearchParams, "getAll" | "has">) {
  const kind = params.has("community") ? "community" : "post";
  const refs = params.getAll(kind);
  const [ref] = refs;
  if (
    (kind === "community" && params.has("post")) ||
    refs.length !== 1 ||
    !ref ||
    !/^[\w-]{1,2048}$/u.test(ref)
  ) {
    return null;
  }
  return { kind, ref };
}
