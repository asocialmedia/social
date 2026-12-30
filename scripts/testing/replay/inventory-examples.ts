import { mastodonAttachmentPath } from "@asm/protocols/discovery";
import { parseFeed } from "@asm/web/src/lib/world/parser";

import { auditInventory } from "./inventory-reconciliation";
import type { InventoryAudit } from "./inventory-reconciliation";

export function inventoryExamples() {
  const at = Date.UTC(2026, 1, 1);
  const createdAt = at - 50_000;
  const published = new Date(createdAt).toISOString();
  const observed = at - 30_000;
  const verified = at - 20_000;
  const expires = at + 30_000;
  const policy = "p1";
  const audit: InventoryAudit = {
    version: 1,
    at,
    policy,
    events: [],
    reviews: [],
    inventory: [],
  };
  function include(
    source: InventoryAudit["events"][number]["source"],
    id: string,
    payload: unknown,
    targets: string[] = [],
    revision = "v1"
  ) {
    const row = { source, id, sequence: 1, revision, policy };
    audit.events.push({
      ...row,
      observed,
      verified,
      expires,
      scope: "public",
      payload,
    });
    audit.inventory.push({ ...row, media: targets.length > 0 });
    if (targets.length)
      audit.reviews.push({
        ...row,
        targets,
        state: "safe",
        assessed: at - 10_000,
        expires,
      });
  }
  for (const kind of ["asm", "community", "video"] as const) {
    const id = `post-${kind}`;
    const isGust = kind === "video";
    include(
      kind,
      id,
      {
        id,
        userId: "writer",
        createdAt,
        content: "Field notes",
        explicitContent: false,
        moderated: false,
        banned: false,
        isGust,
        rootPostId: null,
        community:
          kind === "community"
            ? { id: "group", public: true, removed: false }
            : null,
        attachments: isGust ? [{ id: "clip", type: "VIDEO", ready: true }] : [],
      },
      isGust ? ["clip"] : []
    );
  }
  for (const source of ["bluesky", "mastodon"] as const) {
    const mastodon = source === "mastodon";
    const actor = mastodon
      ? "https://mastodon.social/users/example"
      : "did:plc:abcdefghijklmnopqrstuvwx";
    const url = mastodon
      ? "https://mastodon.social/@example"
      : "https://example.org/profile";
    const id = mastodon
      ? `${actor}/statuses/123`
      : `at://${actor}/app.bsky.feed.post/123`;
    const revision = mastodon ? published : "cid";
    const image = mastodonAttachmentPath(id, revision, 0);
    const text = "Field notes";
    include(
      source,
      id,
      {
        id,
        source,
        revision,
        author: {
          id: actor,
          source,
          handle: mastodon ? "example@mastodon.social" : "example.org",
          displayName: "Example",
          url,
          labels: [],
          upstreamCounts: {},
        },
        url: `${url}/123`,
        text,
        segments: [{ text }],
        createdAt: published,
        indexedAt: new Date(observed).toISOString(),
        countersObservedAt: observed,
        languages: ["en"],
        labels: [],
        tags: [],
        upstreamCounts: { likes: 0, quotes: 0, replies: 0, reposts: 0 },
        media: mastodon
          ? [
              {
                type: "image",
                alt: "Synthetic",
                url: image,
                width: 20,
                height: 20,
              },
            ]
          : [],
      },
      mastodon ? [image] : [],
      revision
    );
  }
  const live = { deleted: false, removed: false, nsfw: false };
  const community = {
    ...live,
    id: 7,
    name: "example",
    visibility: "public",
    ap_id: "https://example.org/c/example",
  };
  const image = "https://example.org/image.png";
  const post = {
    ...live,
    id: 3,
    creator_id: 1,
    community_id: 7,
    ap_id: "https://example.org/post/3",
    name: "Field notes",
    published_at: published,
    url: image,
  };
  const creator = {
    id: 1,
    name: "example",
    ap_id: "https://example.org/u/example",
    deleted: false,
    banned: false,
  };
  include(
    "lemmy",
    post.ap_id,
    {
      community_view: { community },
      post_view: {
        community,
        creator,
        post,
        creator_banned_from_community: false,
      },
    },
    [image]
  );
  const xml = `<rss><channel><item><title>Field notes</title><link>https://example.org/story</link><pubDate>${new Date(createdAt).toUTCString()}</pubDate><enclosure type="image/jpeg" url="${image}"/></item></channel></rss>`;
  const [story] = parseFeed("bbc", xml);
  include("rss", story.key, { xml, outlet: "bbc" }, [image]);
  return audit;
}

if (import.meta.main) {
  const fixture = inventoryExamples();
  const baseline = auditInventory(fixture);
  const edit = fixture.events.find((row) => row.source === "mastodon");
  const removed = fixture.events.find((row) => row.source === "community");
  if (!edit || !removed) throw new Error("Missing examples");
  fixture.events.push(
    { ...edit, sequence: 2, observed: fixture.at, verified: null },
    { ...removed, sequence: 2, scope: "withdrawn", payload: undefined }
  );
  const damaged = auditInventory(fixture);
  const recovered = auditInventory({
    ...fixture,
    inventory: fixture.inventory.filter(
      (row) => row.source !== "mastodon" && row.source !== "community"
    ),
  });
  console.log(JSON.stringify({ baseline, damaged, recovered }, null, 2));
  if (!baseline.consistent || damaged.consistent || !recovered.consistent)
    process.exitCode = 1;
}
