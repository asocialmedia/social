import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import {
  closePrisma,
  closeQueueConnections,
  prisma,
  redis,
  toPrismaDateTime,
} from "@asm/db";

import { disposableUsers } from "@/lib/test-support/disposable-users";

const users = disposableUsers("Community request tests");
const tables = prisma.orm.public;
const slug = `requests-${crypto.randomUUID()}`;
let communityId: string;
let staff: string;
let applicant: string;
let viewer: string | null;
let requestId: string;

mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (viewer ? { user: { id: viewer } } : null),
}));
const { GET: status, PATCH } = await import("./[requestId]/route");
const { GET: list } = await import("./route");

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
  ({ id: requestId } = await tables.CommunityMembers.create({
    communityId,
    status: "PENDING",
    userId: applicant,
  }));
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

const params = () => ({ params: Promise.resolve({ requestId, slug }) });
const url = "http://localhost/api/communities/requests";
const row = () => tables.CommunityMembers.where({ id: requestId }).first();

function decide(decision: string) {
  return PATCH(
    new Request(url, {
      body: JSON.stringify({ decision }),
      method: "PATCH",
    }),
    params()
  );
}

test("authentication and validation protect the persisted pending request", async () => {
  viewer = null;
  const anonymous = await decide("approve");
  expect(anonymous.status).toBe(401);
  viewer = staff;
  const invalid = await decide("activate");
  expect(invalid.status).toBe(400);
  expect(await row()).toMatchObject({ status: "PENDING" });
});

test("lists the real staff queue, honors its cursor, and hides controls after permission loss", async () => {
  const readers = await Promise.all(
    Array.from({ length: 25 }, () => users.create())
  );
  await tables.CommunityMembers.createAll(
    readers.map((userId, index) => ({
      communityId,
      createdAt: toPrismaDateTime(new Date(Date.UTC(2026, 0, 1, 0, 0, index))),
      status: "PENDING",
      userId,
    }))
  );
  const first = await list(new Request(url), params());
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("private, no-store");
  const page = await first.json();
  expect(page.requests).toHaveLength(25);
  expect(page.total).toBe(26);
  expect(page.nextCursor).toBeString();
  const next = await list(
    new Request(`${url}?cursor=${encodeURIComponent(page.nextCursor)}`),
    params()
  );
  expect(next.status).toBe(200);
  const final = await next.json();
  expect(final.requests).toHaveLength(1);
  expect(final.nextCursor).toBeNull();
  expect(page.requests.map(({ id }: { id: string }) => id)).not.toContain(
    final.requests[0].id
  );

  const permitted = await status(new Request(url), params());
  expect(await permitted.json()).toEqual({ canDecide: true, pending: true });
  viewer = applicant;
  const denied = await status(new Request(url), params());
  expect(denied.status).toBe(404);
  expect(await denied.json()).toEqual({ canDecide: false, pending: false });
  viewer = staff;
});

test("approval activates exactly the original request by id", async () => {
  const approved = await decide("approve");
  expect(approved.status).toBe(200);
  expect(await row()).toMatchObject({
    id: requestId,
    status: "ACTIVE",
    userId: applicant,
  });
  const afterApproval = await status(new Request(url), params());
  expect(await afterApproval.json()).toEqual({
    canDecide: true,
    pending: false,
  });
});
