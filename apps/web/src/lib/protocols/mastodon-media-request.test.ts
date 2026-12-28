import { expect, mock, test } from "bun:test";

const actor = "https://mastodon.social/users/alice";
const uri = `${actor}/statuses/100`;
const hidden = new Set<string>();
const blocked = new Set<string>();
const getHidden = mock((_ids: string[]) => Promise.resolve(hidden));
mock.module("@asm/db", () => ({
  externalBlockIds: () => Promise.resolve(blocked),
  hiddenExternalTargets: getHidden,
  externalTargetHidden: (id: string) => Promise.resolve(hidden.has(id)),
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve({ user: { id: "viewer" } }),
}));
const revision = "2026-10-18T10:00:00.000Z";
const status = {
  post: {
    id: uri,
    revision,
    text: "fixture",
    media: Array.from({ length: 4 }, () => ({ type: "image", alt: "" })),
  },
  attachments: Array.from(
    { length: 4 },
    (_, i) =>
      `https://files.mastodon.social/media_attachments/files/111/222/333/original/test${
        i
      }.jpg`
  ),
};
const signals: AbortSignal[] = [];
const lookup = mock(async (_input: unknown, signal: AbortSignal) => {
  signals.push(signal);
  await Bun.sleep(5);
  signal.throwIfAborted();
  return status;
});
mock.module("@/lib/protocols/mastodon-service", () => ({
  readMastodonResource: lookup,
}));
mock.module("@/lib/protocols/mastodon-image", () => ({
  mastodonImage: () => Promise.resolve(null),
}));
const allowed = mock(() => Promise.resolve(true));
mock.module("@/lib/protocols/mastodon-media-current", () => ({
  mastodonMediaCurrent: allowed,
}));
const photo = mock(() => Promise.resolve(Buffer.from("classified")));
mock.module("@/lib/protocols/mastodon-video", () => ({
  classifiedMastodonPhoto: photo,
  classifiedMastodonClip: () => Promise.resolve(null),
  clipResponse: mock(),
}));
const { GET } = await import("@/app/api/protocols/mastodon/attachment/route");
const { readMastodonMediaStatus } = await import("./mastodon-media-request");
const request = (index: number) =>
  new Request(
    `https://asm.test/api/protocols/mastodon/attachment?${new URLSearchParams({
      uri,
      revision,
      index: String(index),
    })}`
  );

test("four concurrent tiles share one status read but keep distinct viewer and safety checks", async () => {
  const responses = await Promise.all(
    [0, 1, 2, 3].map((index) => GET(request(index)))
  );
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(getHidden).toHaveBeenCalledTimes(4);
  expect(getHidden).toHaveBeenCalledWith([actor, uri]);
  expect(photo).toHaveBeenCalledTimes(4);
  expect(allowed).toHaveBeenCalledTimes(4);
  for (const response of responses) {
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("server-timing")).toContain("safety;dur=");
  }
  await GET(request(0));
  expect(lookup).toHaveBeenCalledTimes(2);
});

test("a block or an actor/post takedown prevents lookup and a late withdrawal withholds bytes", async () => {
  const before = lookup.mock.calls.length;
  hidden.add(actor);
  const actorResponse = await GET(request(0));
  expect(actorResponse.status).toBe(404);
  hidden.clear();
  hidden.add(uri);
  const postResponse = await GET(request(0));
  expect(postResponse.status).toBe(404);
  hidden.clear();
  blocked.add(actor);
  const blockResponse = await GET(request(0));
  expect(blockResponse.status).toBe(404);
  blocked.clear();
  expect(lookup).toHaveBeenCalledTimes(before);
  allowed.mockResolvedValueOnce(false);
  const withdrawn = await GET(request(0));
  expect(withdrawn.status).toBe(404);
});

test("cancelling one tile leaves sibling reads live, isolates revisions and cancels orphaned requests", async () => {
  const before = lookup.mock.calls.length;
  const first = new AbortController();
  const second = new AbortController();
  const other = new AbortController();
  const a = readMastodonMediaStatus(uri, revision, first.signal);
  const b = readMastodonMediaStatus(uri, revision, second.signal);
  const unrelated = readMastodonMediaStatus(uri, "changed", other.signal);
  expect(lookup.mock.calls.length - before).toBe(2);
  first.abort();
  await expect(a).rejects.toThrow();
  expect(signals.at(-2)?.aborted).toBe(false);
  other.abort();
  await expect(unrelated).rejects.toThrow();
  expect(signals.at(-1)?.aborted).toBe(true);
  expect(await b).toEqual(status);
});
