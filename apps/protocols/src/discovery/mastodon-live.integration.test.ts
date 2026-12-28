import { afterAll, expect, test } from "bun:test";

import {
  mastodonResourceSchema,
  mastodonInventoryFor,
  mastodonCircuit,
} from "@asm/protocols/discovery";
import Redis from "ioredis";

import { mastodonOperation } from "../reader/mastodon-read";
import { mastodonFixture } from "./mastodon-fixture";
import { createMastodonResource } from "./mastodon-resource";

if (process.env.ASM_TEST_CONTAINERS !== "1" || !process.env.REDIS_URL) {
  throw new Error("Run with the isolated integration runner");
}
const store = new Redis(process.env.REDIS_URL);
const jsonResponse = (data: unknown) => Promise.resolve(Response.json(data));
const fail = () => Promise.resolve(new Response(null, { status: 503 }));
const origin = `people-${crypto.randomUUID()}.social`;
const root = JSON.parse(
  JSON.stringify(mastodonFixture).replaceAll("mastodon.social", origin)
) as typeof mastodonFixture;
const prefix = mastodonInventoryFor(origin);
afterAll(async () => {
  const keys = await store.keys(`${prefix}*`);
  if (keys.length) {
    await store.del(...keys);
  }
  await store.quit();
});
const search = (scope: string, term: string, instance = origin) =>
  new Request(
    `http://localhost/v1/mastodon?${new URLSearchParams({
      kind: "search",
      scope,
      term,
      instance,
    })}`
  );

test("exact search binds WebFinger to the original, refuses another account and respects actor fences", async () => {
  let actor = root.account.uri;
  const load = createMastodonResource(store, (raw) => {
    const target = new URL(raw);
    if (mastodonOperation(target) === "webfinger") {
      return jsonResponse({
        subject: `acct:team@${origin}`,
        links: [
          { rel: "self", type: "application/activity+json", href: actor },
        ],
      });
    }
    expect(mastodonOperation(target)).toBe("account");
    return jsonResponse(root.account);
  });
  const find = async () =>
    mastodonResourceSchema.parse(await load(search("account", "team")))
      .profiles;
  expect(await find()).toMatchObject([{ id: actor }]);
  actor = actor.replace("/team", "/other");
  expect(await find()).toEqual([]);
  actor = root.account.uri;
  await store.set(`${prefix}:restricted:${actor}`, "1", "EX", 30);
  expect(await find()).toEqual([]);
  await store.del(`${prefix}:restricted:${actor}`);
});

test("a remote directory entry is used only after confirming its origin and discovery settings", async () => {
  const directory = `directory-${crypto.randomUUID()}.social`;
  let discoverable = true;
  const load = createMastodonResource(store, (raw) => {
    const target = new URL(raw);
    if (target.hostname === directory) {
      return jsonResponse({
        accounts: [
          {
            ...root.account,
            display_name: "Untrusted",
            acct: `team@${origin}`,
          },
        ],
      });
    }
    expect(target.hostname).toBe(origin);
    return jsonResponse({ ...root.account, discoverable });
  });
  const find = async () =>
    mastodonResourceSchema.parse(
      await load(search("profile", "team", directory))
    ).profiles;
  expect(await find()).toMatchObject([
    { displayName: "Team", id: root.account.uri },
  ]);
  discoverable = false;
  expect(await find()).toEqual([]);
});

test("dynamic tag results pass the same public eligibility and revision checks as inventory", async () => {
  const unsafe = { ...root, sensitive: true };
  const load = createMastodonResource(store, (raw) => {
    expect(mastodonOperation(new URL(raw))).toBe("tag");
    return jsonResponse([root, unsafe, { ...root, visibility: "private" }]);
  });
  const resource = mastodonResourceSchema.parse(
    await load(search("tag", "software"))
  );
  expect(resource.items.map((post) => post.id)).toEqual([root.uri]);
  expect(await store.get(`${prefix}:revision:123`)).toBeTruthy();
});

test("transport failures open only the affected origin circuit and throttling honours Retry-After", async () => {
  const { signal } = new AbortController();
  const circuitKey = `${prefix}:circuit`;

  await Promise.all(
    [1, 2, 3].map(() => mastodonCircuit(store, circuitKey, signal, fail))
  );
  await expect(
    mastodonCircuit(store, circuitKey, signal, fail)
  ).rejects.toThrow("cooling down");
  const other = `${prefix}:other`;
  await mastodonCircuit(store, other, signal, () =>
    Promise.resolve(
      new Response(null, { status: 429, headers: { "retry-after": "130" } })
    )
  );
  expect(await store.ttl(`${other}:pause`)).toBeGreaterThan(120);
});
