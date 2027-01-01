import { errors, SignJWT, jwtVerify } from "jose";
import { z } from "zod";

import { warmImpressionSurface } from "./native-prefetch";

const observationSchema = z.object({
  authorId: z.string().max(2300),
  decision: z
    .object({
      policy: z.literal("native-v15"),
      mode: z.enum(["personalized", "trending", "latest"]),
      surface: z.enum(["home", "explore"]),
      contentKind: z.enum(["post", "gust"]),
      revisionAt: z.number().int(),
      position: z.number().int().min(0).max(399),
    })
    .optional(),
  discovery: z
    .strictObject({
      policy: z.literal("discovery-mmr-v2"),
      arm: z.enum(["control", "mmr"]),
      position: z.number().int().min(0).max(49),
    })
    .optional(),
  hasImage: z.boolean(),
  historySurface: z.string().max(100).optional(),
  hasVideo: z.boolean(),
  postId: z.string().max(2300),
  profileId: z.string().max(64),
  publicContent: z.boolean().default(false),
  revision: z.number().int().nonnegative(),
  source: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  topics: z.array(z.string().min(2).max(64)).max(20),
});
export type NetworkObservation = z.infer<typeof observationSchema>;

// Only these field names and validation codes may reach the source health log.
export class ObservationValidationError extends Error {
  constructor(
    field: keyof NetworkObservation | "receipt" | "token",
    code: string
  ) {
    super(`observation.${field}.${code}`);
    this.name = "ObservationValidationError";
  }
}

function signingKey() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET is required");
  }
  return new TextEncoder().encode(secret);
}

// A badge can stay unopened throughout the discovery window. Learning still expires after 15 minutes.
const learningLifetime = "15m";
const deliveryLifetime = "7d";
// Explore can wait 30 minutes to display a page. The observation queue can
// retry for 15 more. Allow one minute for the head cache and transport.
const warmDeliveryLifetime = "46m";
// Both externalPostSchema and the network events API reject longer tokens.
const tokenLimit = 8000;
export async function signNetworkObservation(
  userId: string,
  observation: NetworkObservation
): Promise<string> {
  const result = observationSchema.safeParse(observation);
  if (!result.success) {
    const [issue] = result.error.issues;
    const field = observationSchema.keyof().safeParse(issue?.path[0]);
    throw new ObservationValidationError(
      field.success ? field.data : "receipt",
      issue?.code ?? "invalid"
    );
  }
  const receipt = result.data;
  const supportsDelivery =
    (receipt.source === "bluesky" || receipt.source === "mastodon") &&
    receipt.historySurface;
  const standardLifetime = supportsDelivery
    ? deliveryLifetime
    : learningLifetime;
  const lifetime = warmImpressionSurface(receipt)
    ? warmDeliveryLifetime
    : standardLifetime;
  const sign = (topics: string[]) =>
    new SignJWT({ ...receipt, topics })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("asm:network-observation")
      .setAudience(userId)
      .setIssuedAt()
      .setExpirationTime(lifetime)
      .sign(signingKey());
  const token = await sign(receipt.topics);
  if (token.length <= tokenLimit) {
    return token;
  }
  // Diagnostics must never displace topic evidence or prevent a card from loading.
  if (receipt.decision || receipt.discovery) {
    return signNetworkObservation(userId, {
      ...receipt,
      decision: undefined,
      discovery: undefined,
    });
  }
  // A long DID appears twice, and a multilingual topic may take several bytes
  // per character. Trim only optional tail topics, preserving every binding.
  let excess = Math.ceil(((token.length - tokenLimit) * 3) / 4);
  const topics = [...receipt.topics];
  const encoder = new TextEncoder();
  while (topics.length && excess > 0) {
    excess -= encoder.encode(JSON.stringify(topics.pop())).length;
  }
  const compact = await sign(topics);
  if (compact.length > tokenLimit) {
    throw new ObservationValidationError("token", "too_big");
  }
  return compact;
}

export async function verifyNetworkObservation(
  userId: string,
  token: string,
  purpose: "learning" | "delivery" = "learning"
): Promise<NetworkObservation> {
  const { payload } = await jwtVerify(token, signingKey(), {
    algorithms: ["HS256"],
    audience: userId,
    issuer: "asm:network-observation",
    maxTokenAge: purpose === "delivery" ? deliveryLifetime : learningLifetime,
  });
  return observationSchema.parse(payload);
}

// Only an impression of a signed speculative ASM row may use the extra time.
// Ordinary impressions, interest signals and federation keep their own limits.
export async function verifyNetworkEvent(
  userId: string,
  token: string,
  eventType: string
) {
  if (eventType === "FEED_DELIVERED") {
    return verifyNetworkObservation(userId, token, "delivery");
  }
  try {
    return await verifyNetworkObservation(userId, token);
  } catch (error) {
    if (
      eventType !== "IMPRESSION" ||
      !(error instanceof errors.JWTExpired) ||
      error.claim !== "iat"
    ) {
      throw error;
    }
    const receipt = await verifyNetworkObservation(userId, token, "delivery");
    if (!warmImpressionSurface(receipt)) {
      throw error;
    }
    return receipt;
  }
}
