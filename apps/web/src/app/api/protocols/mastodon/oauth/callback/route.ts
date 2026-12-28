import { cookies } from "next/headers";

import { getSessionFromApi } from "@/lib/auth/session";
import {
  finishMastodonOAuth,
  mastodonCookie,
  mastodonOAuthOrigin,
} from "@/lib/protocols/mastodon-oauth";

export async function GET(request: Request) {
  const jar = await cookies();
  const state = jar.get(mastodonCookie)?.value;
  const params = new URL(request.url).searchParams;
  let location = new URL(
    "/settings?tab=account&mastodon=error",
    mastodonOAuthOrigin()
  ).href;
  if (state && params.get("state") === state) {
    jar.delete(mastodonCookie);
    const session = await getSessionFromApi();
    const viewer = session?.user;
    location = await finishMastodonOAuth(
      params,
      state,
      viewer?.emailVerified ? viewer.id : undefined,
      request.signal
    ).catch(() => location);
  }
  return new Response(null, {
    status: 303,
    headers: {
      "cache-control": "no-store",
      location,
      "referrer-policy": "no-referrer",
    },
  });
}
