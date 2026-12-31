import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { closePrisma, closeQueueConnections, prisma, redis } from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Community ranking tests");
const tables = prisma.orm.public;
const slug = `requests-${crypto.randomUUID()}`;
let communityId: string;
let staff: string;
let applicant: string;
let viewer: string | null;

mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({
    result: viewer ? { user: { id: viewer } } : null,
  }),
}));
const { GET } = await import("./route");

beforeAll(async () => {
  [staff, applicant] = await Promise.all([users.create(), users.create()]);
  viewer = staff;
  const community = await tables.Communities.create({
    _type: "PRIVATE",
    description: "A private group",
    name: "Requests",
    ownerId: staff,
    slug,
  });
  communityId = community.id;
  await tables.CommunityMembers.create({
    communityId,
    role: "OWNER",
    userId: staff,
  });
  await tables.CommunityMembers.create({
    communityId,
    status: "PENDING",
    userId: applicant,
  });
});
afterAll(async () => {
  try {
    await tables.Communities.where({ id: communityId }).deleteAndCount();
    await users.clean();
  } finally {
    await closeQueueConnections();
    redis.disconnect();
    await closePrisma();
  }
});

const read = (query: string) =>
  GET(
    new Request(`http://localhost/api/communities/${slug}/members?${query}`),
    { params: Promise.resolve({ slug }) }
  );

test("rank the entire active roster before limiting without disclosing pending or private members", async () => {
  const leader = await users.create();
  await tables.Users.where({ id: leader }).updateFirst({ aura: 123 });
  await tables.Users.where({ id: applicant }).updateFirst({ aura: 500 });
  await tables.CommunityMembers.create({
    communityId,
    role: "PARTICIPANT",
    userId: leader,
  });
  const response = await read("sort=aura&limit=1");
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.members).toHaveLength(1);
  expect(body.members[0].user.id).toBe(leader);
  expect(body.nextOffset).toBe(1);
  const next = await read("sort=aura&limit=1&offset=1");
  const second = await next.json();
  expect(
    second.members.map((member: { user: { id: string } }) => member.user.id)
  ).toEqual([staff]);
  expect(second.nextOffset).toBeNull();
  const invalid = await read("offset=-1");
  expect(invalid.status).toBe(400);
  const badgeResponse = await read("sort=aura&limit=1&badged=1");
  const badged = await badgeResponse.json();
  expect(badged.members[0].user.id).toBe(staff);
  viewer = null;
  const denied = await read("sort=aura&limit=1");
  expect(denied.status).toBe(404);
});
