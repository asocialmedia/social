import { afterAll, expect, mock, test } from "bun:test";

import { prisma, closePrisma, redis } from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Use isolated integration services");
}
const [reporter, subject, reviewer, second] = Array.from({ length: 4 }, () =>
  crypto.randomUUID()
);
let actor: string | null = null;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (actor ? { user: { id: actor } } : null),
}));
const { POST, GET } = await import("./route");
const url = "http://localhost/api/safety";
function send(body: object) {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}
async function status(response: Promise<Response>) {
  const result = await response;
  return result.status;
}
const db = prisma.orm.public;
afterAll(async () => {
  await db.SafetyCases.where({ reporterId: reporter }).deleteAndCount();
  await db.Users.where((u) =>
    u.id.in([reporter, subject, reviewer, second])
  ).deleteAndCount();
  redis.disconnect();
  await closePrisma();
});
test("reports deduplicate, protect reporter identity, serialize decisions and require independent appeals", async () => {
  await Promise.all(
    [reporter, subject, reviewer, second].map((id, i) =>
      db.Users.create({
        id,
        username: id,
        displayName: id,
        role: ["user", "user", "admin", "safety_reviewer"][i],
      })
    )
  );
  const body = {
    kind: "account",
    id: subject,
    category: "Spam",
    detail: "Bot activity",
    explanation: "private context",
  };
  expect(await status(send(body))).toBe(401);
  actor = reporter;
  expect(await status(send({ ...body, detail: "invalid" }))).toBe(400);
  expect(await status(GET(new Request(`${url}?view=queue`)))).toBe(403);
  const responses = await Promise.all([send(body), send(body)]);
  expect(responses.map((r) => r.status).toSorted()).toEqual([200, 201]);
  const { id } = await responses[0].json();
  const act = (action: string, version: number) =>
    send({ action, version, id, reason: "policy" });
  actor = reviewer;
  const queue = await GET(new Request(`${url}?view=queue`));
  expect(await queue.text()).not.toContain(reporter);
  expect(await status(act("claim", 0))).toBe(200);
  const decisions = await Promise.all([
    status(act("warn", 1)),
    status(act("warn", 1)),
  ]);
  expect(decisions.toSorted()).toEqual([200, 409]);
  actor = subject;
  const account = await GET(new Request(`${url}?view=account`));
  expect(await account.text()).not.toContain("private context");
  expect(await status(act("appeal", 2))).toBe(200);
  actor = reviewer;
  expect(await status(act("accept", 3))).toBe(403);
  actor = second;
  expect(await status(act("accept", 3))).toBe(200);
  expect(await db.SafetyEvents.where({ caseId: id }).all()).toHaveLength(5);

  const post = await db.Posts.select("id").create({
    content: "local fixture",
    userId: subject,
  });
  actor = reporter;
  const submitted = await send({ ...body, id: post.id, kind: "post" });
  expect(submitted.status).toBe(201);
  const removal = await submitted.json();
  const review = (action: string, version: number) =>
    status(send({ id: removal.id, action, version, reason: "Spam policy" }));
  actor = reviewer;
  expect(await review("claim", 0)).toBe(200);
  expect(await review("remove", 1)).toBe(200);
  expect(
    await db.Posts.select("moderated").where({ id: post.id }).first()
  ).toEqual({ moderated: true });
  actor = subject;
  expect(await review("appeal", 2)).toBe(200);
  actor = second;
  expect(await review("accept", 3)).toBe(200);
  expect(
    await db.Posts.select("moderated").where({ id: post.id }).first()
  ).toEqual({ moderated: false });
  const notices = await db.Notifications.where({ recipientId: subject }).all();
  expect(notices.length).toBeGreaterThan(0);
  expect(
    notices.every(
      (row) =>
        row.issuerId !== reporter && row._type === "MODERATION" && !row.postId
    )
  ).toBe(true);
});
