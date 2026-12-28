import { mastodonInstance } from "@asm/protocols/discovery";
import { cookies } from "next/headers";
import { z } from "zod";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  consumeProtocolBudget,
  protocolJsonBody,
  protocolRoute,
  ProtocolGatewayError,
} from "@/lib/protocols/gateway";
import {
  finishNativeMastodon,
  launchMastodonOAuth,
  mastodonCookie,
  mastodonOAuthOrigin,
  nativeProof,
  readMastodonConnection,
  ticketSchema,
  unlinkMastodon,
} from "@/lib/protocols/mastodon-oauth";
import { mastodonSource } from "@/lib/protocols/source-adapters";

const inputSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("link"),
    instance: z.string().trim().toLowerCase().pipe(mastodonInstance),
    native: nativeProof.optional(),
  }),
  z.strictObject({
    action: z.literal("finish"),
    code: ticketSchema,
    verifier: z.string().min(43).max(128),
  }),
  z.strictObject({ action: z.literal("unlink") }),
]);

export function POST(request: Request) {
  return protocolRoute(request, "feedback", async () => {
    const session = await getSessionFromApi();
    const user = session?.user;
    if (!user?.id) {
      throw new ProtocolGatewayError(401, "unauthorized");
    }
    await consumeProtocolBudget(user.id, "feedback", true);
    const input = inputSchema.safeParse(await protocolJsonBody(request)).data;
    if (!input) {
      throw new ProtocolGatewayError(400, "invalid_oauth_request");
    }
    if (input.action === "unlink") {
      return Response.json(await unlinkMastodon(user.id, request.signal));
    }
    if (!user.emailVerified) {
      throw new ProtocolGatewayError(403, "verify_email");
    }
    if (input.action === "finish") {
      return Response.json(
        await finishNativeMastodon(user.id, input.code, input.verifier)
      );
    }
    return Response.json(
      await mastodonSource.oauth(
        user.id,
        { instance: input.instance, native: input.native },
        request.signal
      )
    );
  });
}

export function GET(request: Request) {
  return protocolRoute(request, "discovery", async () => {
    const ticket = new URL(request.url).searchParams.get("ticket");
    if (ticket) {
      const code = ticketSchema.safeParse(ticket).data;
      if (!code) {
        throw new ProtocolGatewayError(400, "invalid_link");
      }
      const { state, url } = await launchMastodonOAuth(code);
      const jar = await cookies();
      jar.set(mastodonCookie, state, {
        httpOnly: true,
        maxAge: 600,
        path: "/",
        sameSite: "lax",
        secure: mastodonOAuthOrigin().startsWith("https:"),
      });
      return new Response(null, {
        status: 303,
        headers: { location: url, "referrer-policy": "no-referrer" },
      });
    }
    const session = await getSessionFromApi();
    const user = session?.user;
    return Response.json(
      user?.id
        ? await readMastodonConnection(user.id)
        : { connected: false, handle: "" }
    );
  });
}
