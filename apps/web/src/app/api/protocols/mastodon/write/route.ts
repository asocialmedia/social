import { mastodonWriteSchema } from "@asm/protocols/discovery";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  consumeProtocolBudget,
  ProtocolGatewayError,
  protocolJsonBody,
  protocolRoute,
} from "@/lib/protocols/gateway";
import { mastodonSource } from "@/lib/protocols/source-adapters";

export function POST(request: Request) {
  return protocolRoute(request, "feedback", async () => {
    const session = await getSessionFromApi();
    const user = session?.user;
    if (!user?.id || !user.emailVerified) {
      throw new ProtocolGatewayError(403, "verified_account_required");
    }
    const input = mastodonWriteSchema.safeParse(
      await protocolJsonBody(request, 4096)
    ).data;
    if (!input) {
      throw new ProtocolGatewayError(400, "invalid_action");
    }
    await consumeProtocolBudget(
      user.id,
      input.action === "inspect" ? "read" : "feedback",
      true
    );
    return Response.json(
      await mastodonSource.write(user.id, input, request.signal)
    );
  });
}
