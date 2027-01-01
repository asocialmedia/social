import { expect, setSystemTime, test } from "bun:test";

import { SignJWT } from "jose";

import {
  signNetworkObservation,
  verifyNetworkObservation,
  verifyNetworkEvent,
} from "./network-observation";

const receipt = {
  authorId: "remote-author",
  hasImage: true,
  hasVideo: false,
  postId: "https://future.example/posts/one",
  profileId: "default",
  publicContent: true,
  revision: 2,
  source: "activitypub",
  topics: ["astronomy"],
};

test("signed observations bind source metadata to the correct viewer and reject tampering", async () => {
  const token = await signNetworkObservation("reader-a", receipt);
  expect(await verifyNetworkObservation("reader-a", token)).toEqual(receipt);
  await expect(verifyNetworkObservation("reader-b", token)).rejects.toThrow();
  const [header, , signature] = token.split(".");
  const forged = `${header}.${Buffer.from(JSON.stringify({ ...receipt, topics: ["forged"] })).toString("base64url")}.${signature}`;
  await expect(verifyNetworkObservation("reader-a", forged)).rejects.toThrow();
});

test("expired observations cannot revive old interest or safety settings", async () => {
  const token = await new SignJWT(receipt)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("asm:network-observation")
    .setAudience("reader-a")
    .setIssuedAt(Math.floor(Date.now() / 1000) - 1200)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 1)
    .sign(new TextEncoder().encode(process.env.BETTER_AUTH_SECRET));
  await expect(verifyNetworkObservation("reader-a", token)).rejects.toThrow();
});

test("badge receipts outlive learning only for delivery and expire after seven days", async () => {
  const now = Date.now();
  const badge = {
    ...receipt,
    source: "bluesky",
    historySurface: "bluesky:home:all:default",
  };
  const token = await signNetworkObservation("reader-a", badge);
  const ordinary = await signNetworkObservation("reader-a", receipt);
  try {
    setSystemTime(new Date(now + 20 * 60_000));
    expect(
      await verifyNetworkObservation("reader-a", token, "delivery")
    ).toEqual(badge);
    await expect(verifyNetworkObservation("reader-a", token)).rejects.toThrow();
    await expect(
      verifyNetworkObservation("reader-b", token, "delivery")
    ).rejects.toThrow();
    await expect(
      verifyNetworkObservation("reader-a", ordinary, "delivery")
    ).rejects.toThrow();
    setSystemTime(new Date(now + 7 * 86_400_000 + 1000));
    await expect(
      verifyNetworkObservation("reader-a", token, "delivery")
    ).rejects.toThrow();
  } finally {
    setSystemTime();
  }
});

test("invalid receipt diagnostics name only the failing field and validation code", async () => {
  const privateValue = "sensitive".repeat(300);
  await expect(
    signNetworkObservation("reader-a", {
      ...receipt,
      authorId: privateValue,
    })
  ).rejects.toMatchObject({
    name: "ObservationValidationError",
    message: "observation.authorId.too_big",
  });
  await expect(
    signNetworkObservation("reader-a", {
      ...receipt,
      topics: [privateValue],
    })
  ).rejects.toMatchObject({ message: "observation.topics.too_big" });
});

test("long Bluesky identities and multilingual topics fit delivery and events without truncating identifiers", async () => {
  const authorId = `did:web:${"x".repeat(2040)}`;
  const expected = {
    ...receipt,
    authorId,
    source: "bluesky",
    historySurface: "bluesky:home:all:default",
    postId: `at://${authorId}/app.bsky.feed.post/abcdefghij`,
    topics: Array.from({ length: 20 }, (_, index) => "文".repeat(60) + index),
  };
  const token = await signNetworkObservation("reader-a", expected);
  expect(token.length).toBeLessThanOrEqual(8000);
  const observed = await verifyNetworkObservation(
    "reader-a",
    token,
    "delivery"
  );
  expect(observed.topics.length).toBeGreaterThan(0);
  expect(observed.topics.length).toBeLessThan(expected.topics.length);
  expect(observed).toEqual({
    ...expected,
    topics: expected.topics.slice(0, observed.topics.length),
  });
  await expect(verifyNetworkObservation("reader-b", token)).rejects.toThrow();
});

test("cached ASM impressions can confirm delivery through Explore retention and retry, without extending learning", async () => {
  const now = Date.now();
  const prepared = {
    ...receipt,
    source: "asm",
    historySurface: "home:gust:trending",
  };
  const token = await signNetworkObservation("reader-a", prepared);
  const page = await signNetworkObservation("reader-a", {
    ...prepared,
    historySurface: "explore:post:personalized",
  });
  const ordinary = await signNetworkObservation("reader-a", {
    ...receipt,
    source: "asm",
  });
  const external = await signNetworkObservation("reader-a", {
    ...receipt,
    source: "bluesky",
    historySurface: "bluesky:home:all:default",
  });
  try {
    expect(await verifyNetworkEvent("reader-a", token, "DWELL")).toEqual(
      prepared
    );
    const checkDelivery = async (minutes: number) => {
      setSystemTime(new Date(now + minutes * 60_000));
      expect(await verifyNetworkEvent("reader-a", token, "IMPRESSION")).toEqual(
        prepared
      );
      const impression = await verifyNetworkEvent(
        "reader-a",
        page,
        "IMPRESSION"
      );
      expect(impression.historySurface).toBe("explore:post:personalized");
      await Promise.all(
        ["BOOKMARK", "DWELL", "COMMENT"].map(async (action) => {
          await expect(
            verifyNetworkEvent("reader-a", token, action)
          ).rejects.toThrow();
        })
      );
      await expect(
        verifyNetworkEvent("reader-b", token, "IMPRESSION")
      ).rejects.toThrow();
      await expect(
        verifyNetworkEvent("reader-a", ordinary, "IMPRESSION")
      ).rejects.toThrow();
      await expect(
        verifyNetworkEvent("reader-a", external, "IMPRESSION")
      ).rejects.toThrow();
      const badge = await verifyNetworkEvent(
        "reader-a",
        external,
        "FEED_DELIVERED"
      );
      expect(badge.source).toBe("bluesky");
    };
    await checkDelivery(20);
    await checkDelivery(30);
    await checkDelivery(45);
    setSystemTime(new Date(now + 47 * 60_000));
    await expect(
      verifyNetworkEvent("reader-a", token, "IMPRESSION")
    ).rejects.toThrow();
  } finally {
    setSystemTime();
  }
});
