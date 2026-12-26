import { readNetworkPreferences, readPrivateBirthday } from "@asm/db";

import { getUserData } from "@/hooks/users/use-user-data";
import { getSessionFromApi } from "@/lib/auth/session";

const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie, Authorization, X-Export-Account",
  "cross-origin-resource-policy": "same-origin",
};

export async function GET(request: Request) {
  const session = await getSessionFromApi();
  const actor = session?.user?.id;
  if (!actor) {
    return new Response(null, { headers, status: 401 });
  }
  if (
    request.headers.get("x-export-account") !== actor ||
    (request.headers.has("sec-fetch-site") &&
      request.headers.get("sec-fetch-site") !== "same-origin")
  ) {
    return new Response(null, { headers, status: 403 });
  }
  const account = await getUserData(actor);
  if (account?.id !== actor) {
    return new Response(null, { headers, status: 403 });
  }
  const [birthday, { preferences }] = await Promise.all([
    readPrivateBirthday(actor),
    readNetworkPreferences(actor),
  ]);
  // Keep this allowlist independent from additions to the session and profile queries.
  return Response.json(
    {
      format: "asm-account-export-v1",
      exportedAt: new Date().toISOString(),
      account: {
        id: actor,
        username: account.username,
        displayName: account.displayName,
        email: account.email,
        emailVerified: account.emailVerified,
        createdAt: account.createdAt,
        birthday,
        bio: account.bio,
        customDomain: account.customDomain,
        customUrls: account.customUrls,
        groupAddPolicy: account.groupAddPolicy,
        twoFactorEnabled: account.twoFactorEnabled,
      },
      memberships: account.communityMemberships.map(({ community, role }) => ({
        name: community.name,
        slug: community.slug,
        role,
      })),
      networkPreferences: preferences,
    },
    { headers }
  );
}
