import { campaignFeedback } from "@asm/db";
import {
  mastodonExclusion,
  externalFeedbackSchema,
} from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  readExternalFeedback,
  writeExternalFeedback,
} from "@/lib/protocols/feedback";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { notifyMastodonChange } from "@/lib/protocols/mastodon-sync";
import { reportFeedFeedback } from "@/lib/recommendations/feed-authority";

export function GET(request: Request) {
  return protocolRoute(request, "feedback", async () => {
    const session = await getSessionFromApi();
    const viewer = session?.user.id;
    if (!viewer) {
      throw new ProtocolGatewayError(401, "unauthorized");
    }
    await consumeProtocolBudget(viewer, "read", true);
    const excluded = [...(await readExternalFeedback(viewer, true))].filter(
      mastodonExclusion
    );
    return Response.json(
      { viewer, excluded },
      { headers: { "cache-control": "private, no-store" } }
    );
  });
}
function handle(request: Request, remove: boolean) {
  return protocolRoute(request, "feedback", async () => {
    const feedback = externalFeedbackSchema.safeParse(
      await protocolJsonBody(request)
    );
    if (
      !feedback.success ||
      (feedback.data.authorId.startsWith("did:") &&
        !feedback.data.postId.startsWith(`at://${feedback.data.authorId}/`))
    ) {
      throw new ProtocolGatewayError(400, "invalid_preference");
    }
    const session = await getSessionFromApi();
    if (!session?.user.id) {
      return Response.json(
        { error: "Sign in to sync preferences" },
        { status: 401 }
      );
    }
    await consumeProtocolBudget(session.user.id, "feedback", true);
    await writeExternalFeedback(session.user.id, feedback.data, remove);
    if (feedback.data.authorId.startsWith("https://")) {
      await notifyMastodonChange(session.user.id);
    }
    if (feedback.data.scope === "post") {
      await campaignFeedback(
        session.user.id,
        feedback.data.postId,
        remove
      ).catch(() => null);
    }
    const event = remove ? "UNDO_NOT_INTERESTED" : "NOT_INTERESTED";
    reportFeedFeedback(
      feedback.data.authorId.startsWith("did:") ? "bluesky" : "mastodon",
      { [event]: 1 }
    );
    return Response.json({ saved: true });
  });
}
export function POST(request: Request) {
  return handle(request, false);
}
export function DELETE(request: Request) {
  return handle(request, true);
}
