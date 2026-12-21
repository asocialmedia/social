import { readPrivateBirthday } from "@asm/db";

import { getSessionFromApi } from "@/lib/auth/session";

export async function GET() {
  const session = await getSessionFromApi();
  const headers = {
    "cache-control": "private, no-store",
    vary: "Cookie, Authorization",
  };
  if (!session?.user.id) {
    return Response.json({ error: "Unauthorized" }, { headers, status: 401 });
  }
  return Response.json(
    { birthday: await readPrivateBirthday(session.user.id) },
    { headers }
  );
}
