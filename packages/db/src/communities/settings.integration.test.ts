import { expect, test } from "bun:test";

import {
  prisma,
  createCommunity,
  joinCommunity,
  leaveCommunity,
  setMemberRole,
  canViewCommunityById,
  getCommunityPreview,
  changeInvitation,
  listInvitations,
  updateCommunitySettings,
} from "@asm/db";

import { removeFounderFixtures } from "./founder-fixture";

test("staff manage identity, only owners change access and invitations work once", async () => {
  const slug = `club${crypto.randomUUID().slice(0, 8)}`;
  const owner = `${slug}owner`;
  const mod = `${slug}staff`;
  const reader = `${slug}reader`;
  try {
    await Promise.all(
      [owner, mod, reader].map((id) =>
        prisma.orm.public.Users.create({
          id,
          username: id,
          displayName: id,
          email: `${id}@example.test`,
        })
      )
    );
    const initial = {
      name: "Photography",
      description: "Share photos",
      topics: ["art"],
      accentColor: "pine",
    };
    const { id } = await createCommunity({ ...initial, ownerId: owner, slug });
    const updated = {
      ...initial,
      name: "Photo lab",
      rules: ["Respect others", "Credit photographers"],
    };
    await joinCommunity(id, mod);
    await expect(updateCommunitySettings(id, mod, updated)).rejects.toThrow(
      "Only community staff"
    );
    await setMemberRole(id, owner, mod, "MODERATOR");
    expect(await updateCommunitySettings(id, mod, updated)).toMatchObject(
      updated
    );
    await expect(
      updateCommunitySettings(id, mod, { ...updated, access: "PUBLIC" })
    ).rejects.toThrow("Only the owner");
    await updateCommunitySettings(id, owner, { ...updated, access: "INVITE" });
    expect(await canViewCommunityById(id, reader)).toBe(false);
    await expect(joinCommunity(id, reader)).rejects.toThrow("invitation");
    await changeInvitation(id, mod, reader, false);
    expect(await listInvitations(id, owner)).toEqual([reader]);
    const preview = await getCommunityPreview(slug, reader);
    expect(preview?.permissions.invited).toBe(true);
    await changeInvitation(id, mod, reader, true);
    await expect(joinCommunity(id, reader)).rejects.toThrow("invitation");
    await changeInvitation(id, owner, reader, false);
    expect(await joinCommunity(id, reader)).toEqual({ status: "ACTIVE" });
    expect(await listInvitations(id, owner)).toEqual([]);
    expect(await canViewCommunityById(id, reader)).toBe(true);
    await leaveCommunity(id, reader);
    await expect(joinCommunity(id, reader)).rejects.toThrow("invitation");
    await updateCommunitySettings(id, owner, { ...updated, access: "PRIVATE" });
    expect(await joinCommunity(id, reader)).toEqual({ status: "PENDING" });
  } finally {
    await removeFounderFixtures(owner, [mod, reader]);
  }
});
