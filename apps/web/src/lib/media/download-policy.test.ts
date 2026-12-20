import { expect, test } from "bun:test";

import { blueskyAsset, downloadBudgets, videoBlobUrl } from "./download-policy";

const did = "did:plc:abcdefghijklmnopqrstuvwx";
const cid = `b${"a".repeat(58)}`;
test("download targets must match the resolved author and exact delivery origin", () => {
  const image = {
    type: "image" as const,
    alt: "",
    url: `https://cdn.bsky.app/img/feed_fullsize/plain/${did}/${cid}@jpeg`,
  };
  expect(blueskyAsset(image, did)?.cid).toBe(cid);
  expect(blueskyAsset(image, did.replace("a", "b"))).toBeUndefined();
  for (const url of [
    `${image.url}?url=other`,
    image.url.replace("cdn.bsky.app", "cdn.bsky.app.example"),
    image.url.replace("https", "http"),
  ]) {
    expect(blueskyAsset({ ...image, url }, did)).toBeUndefined();
  }
  const video = {
    type: "video" as const,
    alt: "",
    url: `https://video.bsky.app/watch/${encodeURIComponent(did)}/${cid}/playlist.m3u8`,
  };
  expect(blueskyAsset(video, did)?.video).toBe(true);
});
test("video resolution only accepts managed PDS endpoints for this DID", () => {
  const identity = (serviceEndpoint: string) => ({
    id: did,
    service: [
      {
        id: "#atproto_pds",
        type: "AtprotoPersonalDataServer",
        serviceEndpoint,
      },
    ],
  });
  expect(
    videoBlobUrl(identity("https://bsky.social"), did, cid)?.searchParams.get(
      "cid"
    )
  ).toBe(cid);
  for (const endpoint of [
    "http://localhost",
    "https://bsky.social@attacker.example",
    "https://bsky.social/other",
  ]) {
    expect(videoBlobUrl(identity(endpoint), did, cid)).toBeUndefined();
  }
});
test("rotating attachments never resets account budgets", () => {
  const limits = downloadBudgets("alice", "photo");
  expect(limits.slice(0, 2)).toEqual(
    downloadBudgets("alice", "video").slice(0, 2)
  );
  expect(limits[2]?.limit).toBe(1);
  expect(limits[2]?.identifier).not.toBe(
    downloadBudgets("bob", "photo")[2]?.identifier
  );
});
