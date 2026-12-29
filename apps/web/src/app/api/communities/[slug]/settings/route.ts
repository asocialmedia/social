import { createCommunitySchema } from "@asm/auth/validation";
import {
  changeInvitation,
  consumeRateLimit,
  getCommunityBySlug,
  listInvitations,
  updateCommunitySettings,
} from "@asm/db";
import { revalidateTag } from "next/cache";
import { z } from "zod";

import {
  communityErrorResponse,
  readJsonBody,
  requireApiUser,
} from "@/communities/api-response";

const settings = createCommunitySchema
  .omit({ type: true, slug: true, mature: true })
  .extend({
    access: z.enum(["PUBLIC", "RESTRICTED", "PRIVATE", "INVITE"]).optional(),
    mature: z.boolean().optional(),
    rules: z
      .array(z.string().trim().min(1).max(250))
      .max(10)
      .transform((rules) => [...new Set(rules)]),
  })
  .strict();
const invitation = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .max(65)
      .transform((name) => name.replace(/^@/, "")),
    revoke: z.boolean(),
  })
  .strict();

async function handle(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const user = await requireApiUser();
  if (!user.ok) {
    return user.response;
  }
  const { userId } = user;
  try {
    const community = await getCommunityBySlug(slug);
    if (!community) {
      return Response.json({ error: "Community not found" }, { status: 404 });
    }
    if (request.method !== "GET") {
      const rate = await consumeRateLimit({
        bucket: "community-settings",
        identifier: userId,
        limit: 40,
        windowSeconds: 600,
      });
      if (!rate.allowed) {
        return Response.json(
          { error: "Too many changes. Try again later." },
          { status: 429 }
        );
      }
      const body = await readJsonBody(request);
      if (request.method === "PATCH") {
        const parsed = settings.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { error: parsed.error.issues[0]?.message },
            { status: 400 }
          );
        }
        const updated = await updateCommunitySettings(
          community.id,
          userId,
          parsed.data
        );
        revalidateTag("og-post-card", { expire: 0 });
        revalidateTag("media-object", { expire: 0 });
        return Response.json({ community: updated });
      }
      const parsed = invitation.safeParse(body);
      if (!parsed.success || !parsed.data.username) {
        return Response.json({ error: "Enter a username" }, { status: 400 });
      }
      await changeInvitation(
        community.id,
        userId,
        parsed.data.username,
        parsed.data.revoke
      );
    }
    return Response.json(
      { invitations: await listInvitations(community.id, userId) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return communityErrorResponse(error, {
      operation: "community.settings",
      slug,
      userId,
    });
  }
}
export { handle as GET, handle as PATCH, handle as POST };
