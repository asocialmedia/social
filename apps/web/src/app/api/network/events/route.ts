import {
  consumeRateLimit,
  readNetworkPreferences,
  recordNetworkSignal,
  removeNetworkSignal,
} from "@asm/db";
import { createLogger } from "@asm/logger";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import { warmImpressionSurface } from "@/lib/recommendations/native-prefetch";
import {
  networkFeedbackSummary,
  verificationFailure,
} from "@/lib/recommendations/network-feedback-summary";
import type {
  FeedbackOutcome,
  Verification,
} from "@/lib/recommendations/network-feedback-summary";
import { verifyNetworkObservation } from "@/lib/recommendations/network-observation";
import { recordServedIds } from "@/lib/recommendations/served-set";
import { isTrustedMutationOrigin } from "@/lib/security/request-origin";

const logger = createLogger({ serviceName: "api-network-events" });
const schema = z.object({
  viewerId: z.string().optional(),
  receiptVersion: z.literal(1).optional(),
  events: z
    .array(
      z.object({
        durationMs: z.number().finite().min(0).max(1_800_000).optional(),
        eventType: z.string().max(40),
        networkToken: z.string().max(8000),
      })
    )
    .min(1)
    .max(50),
});
const kinds = {
  BOOKMARK: "bookmark",
  COMMENT: "comment",
  DOWNVOTE: "downvote",
  NOT_INTERESTED: "notInterested",
  REMOVE_DOWNVOTE: "downvote",
  REMOVE_NOT_INTERESTED: "notInterested",
  SHARE: "amplify",
  SKIP: "skip",
  VIEW_COMPLETE: "viewComplete",
  VOTE: "amplify",
} as const;

export async function POST(request: Request) {
  const session = await getSessionFromApi();
  if (!session?.user.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isTrustedMutationOrigin(request)) {
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  }
  const rate = await consumeRateLimit({
    bucket: "network-learning",
    identifier: session.user.id,
    limit: 120,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return Response.json({ error: "Try again shortly" }, { status: 429 });
  }
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: "Invalid learning events" }, { status: 400 });
  }
  if (
    body.data.viewerId !== undefined &&
    body.data.viewerId !== session.user.id
  ) {
    return Response.json({ error: "Viewer changed" }, { status: 409 });
  }
  const { preferences, revision } = await readNetworkPreferences(
    session.user.id
  );
  const deliveries = new Map<string, Set<string>>();
  const { events } = body.data;
  const checks: Verification[] = [];
  const verified = await Promise.all(
    events.map(async (event, index) => {
      const { eventType } = event;
      if (
        eventType !== "IMPRESSION" &&
        eventType !== "FEED_DELIVERED" &&
        !Object.hasOwn(kinds, eventType) &&
        !(eventType === "DWELL" && (event.durationMs ?? 0) >= 5000)
      ) {
        checks[index] = eventType === "DWELL" ? "shortDwell" : "unsupported";
        return null;
      }
      const receipt = await verifyNetworkObservation(
        session.user.id,
        event.networkToken,
        eventType === "FEED_DELIVERED" ? "delivery" : "learning"
      ).catch((error: unknown) => {
        checks[index] = verificationFailure(error);
        return null;
      });
      if (!receipt) {
        return null;
      }
      if (
        receipt.revision !== revision ||
        !preferences.profiles.some(
          (profile) => profile.id === receipt.profileId
        )
      ) {
        checks[index] = "stale";
        return null;
      }
      checks[index] = receipt.source === "asm" ? "native" : "external";
      return receipt;
    })
  );
  const writes = new Map<string, Promise<FeedbackOutcome>>();
  const outcomes = await Promise.all(
    events.map((event, index): FeedbackOutcome | Promise<FeedbackOutcome> => {
      const receipt = verified[index];
      if (!receipt) {
        return "ignored";
      }
      if (event.eventType === "IMPRESSION") {
        const surface = warmImpressionSurface(receipt);
        if (!surface) {
          return "ignored";
        }
        const ids = deliveries.get(surface) ?? new Set<string>();
        ids.add(receipt.postId);
        deliveries.set(surface, ids);
        return "accepted";
      }
      if (event.eventType === "FEED_DELIVERED") {
        if (
          (receipt.source !== "bluesky" && receipt.source !== "mastodon") ||
          !receipt.historySurface
        ) {
          return "ignored";
        }
        const ids = deliveries.get(receipt.historySurface) ?? new Set<string>();
        ids.add(receipt.postId);
        deliveries.set(receipt.historySurface, ids);
        return "accepted";
      }
      const kind =
        event.eventType === "DWELL"
          ? "dwell"
          : kinds[event.eventType as keyof typeof kinds];
      const documentId = `${receipt.source}:${receipt.postId}`;
      // A removal cannot overtake its add, including on partial failure.
      const key = JSON.stringify([receipt.profileId, documentId, kind]);
      const prior = writes.get(key);
      const change = async (): Promise<FeedbackOutcome> => {
        if (prior && (await prior) === "retry") {
          return "retry";
        }
        const changed =
          event.eventType.startsWith("REMOVE_") &&
          (kind === "downvote" || kind === "notInterested")
            ? await removeNetworkSignal(
                session.user.id,
                receipt.profileId,
                kind,
                documentId
              )
            : await recordNetworkSignal(
                session.user.id,
                receipt.profileId,
                {
                  authorId: `${receipt.source}:${receipt.authorId}`,
                  createdAt: Date.now(),
                  hasImage: receipt.hasImage,
                  hasVideo: receipt.hasVideo,
                  kind,
                  tags: receipt.topics,
                },
                documentId,
                false,
                undefined,
                revision
              );
        return changed ? "accepted" : "unchanged";
      };
      const write = change().catch((): "retry" => "retry");
      writes.set(key, write);
      return write;
    })
  );
  await Promise.all(
    Array.from(deliveries, ([surface, ids]) =>
      recordServedIds(session.user.id, surface, [...ids])
    )
  );
  const summary = networkFeedbackSummary(checks, outcomes);
  const { accepted, retries } = summary;
  const native = verified.filter((receipt) => receipt?.source === "asm");
  const discoveryImpressions = (arm: "control" | "mmr") =>
    verified.filter(
      (receipt, index) =>
        receipt?.discovery?.arm === arm &&
        events[index]?.eventType === "IMPRESSION"
    ).length;
  const joined = native.filter((receipt) => receipt?.decision);
  logger.info(
    {
      event: "network.feedback",
      platform:
        request.headers.get("x-asm-client") === "mobile" ? "mobile" : "other",
      ...summary,
      signedDecisions: joined.length,
      discoveryV2ControlImpressions: discoveryImpressions("control"),
      discoveryV2MmrImpressions: discoveryImpressions("mmr"),
      signedHead: joined.filter(
        (receipt) => receipt?.decision && receipt.decision.position < 20
      ).length,
      signedImpressions: verified.filter(
        (receipt, i) =>
          receipt?.source === "asm" &&
          receipt.decision &&
          events[i]?.eventType === "IMPRESSION"
      ).length,
    },
    "network feedback processed"
  );
  if (retries && !body.data.receiptVersion) {
    return Response.json({ error: "Try again shortly" }, { status: 503 });
  }
  return Response.json(
    body.data.receiptVersion ? { accepted, outcomes } : { accepted },
    { headers: { "cache-control": "private, no-store" } }
  );
}
