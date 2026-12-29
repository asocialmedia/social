import { beforeAll, afterAll, expect, mock, test } from "bun:test";

import {
  getPostDataQuery,
  getUserDataQuery,
  findVisiblePost,
  hasSafetyRestriction,
  messageInteractionAllowed,
  hiddenExternalTargets,
  recordExpiredRestrictions,
  expireSafetyEvidence,
  toPrismaDateTime,
  prisma,
  closePrisma,
  redis,
} from "@asm/db";
import { replyReportKind } from "@asm/messages";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Use isolated integration services");
}
const [reporter, subject, reviewer, second, moderator] = Array.from(
  { length: 5 },
  () => crypto.randomUUID()
);
let actor: string | null = null;
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => (actor ? { user: { id: actor } } : null),
}));
const mastodonActor = "https://mastodon.social/users/public_artist";
mock.module("@/lib/protocols/mastodon-service", () => ({
  readMastodonResource: (query: {
    kind: string;
    uri?: string;
    actor?: string;
  }) =>
    query.kind === "profile"
      ? { author: { id: mastodonActor } }
      : { post: { id: query.uri } },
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
async function historyText(view: "account" | "reports") {
  const response = await GET(new Request(`${url}?view=${view}`));
  expect(response.status).toBe(200);
  return response.text();
}
async function status(response: Promise<Response>) {
  const result = await response;
  return result.status;
}
const db = prisma.orm.public;
afterAll(async () => {
  await db.SafetyCases.where({ reporterId: reporter }).deleteAndCount();
  await db.Users.where((u) =>
    u.id.in([reporter, subject, reviewer, second, moderator])
  ).deleteAndCount();
  redis.disconnect();
  await closePrisma();
});
beforeAll(async () => {
  await Promise.all(
    [reporter, subject, reviewer, second, moderator].map((id, i) =>
      db.Users.create({
        id,
        username: id,
        displayName: id,
        role: ["user", "user", "admin", "safety_reviewer", "safety_moderator"][
          i
        ],
      })
    )
  );
});
test("reports deduplicate, protect reporter identity, serialize decisions and require independent appeals", async () => {
  const body = {
    kind: "account",
    id: subject,
    category: "Spam",
    detail: "Bot activity",
    explanation: "private context",
  };
  actor = null;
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
  const filtered = async (filter: string) => {
    const response = await GET(
      new Request(`${url}?view=queue&filter=${encodeURIComponent(filter)}`)
    );
    expect(response.status).toBe(200);
    return response.text();
  };
  expect(await filtered("Unassigned")).toContain(id);
  const scoped = await GET(
    new Request(
      `${url}?view=queue&category=Spam&age=Past%20day&kind=account&sort=Oldest`
    )
  );
  const entries = await scoped.json();
  expect(entries.rows).toContainEqual(
    expect.objectContaining({ id, relatedCount: 1, recentCount: 1 })
  );
  const unrelated = await GET(new Request(`${url}?view=queue&kind=reply`));
  expect(await unrelated.text()).not.toContain(id);
  expect(await status(GET(new Request(`${url}?view=queue&kind=%25`)))).toBe(
    400
  );

  expect(await filtered("High priority")).not.toContain(id);
  expect(await filtered("External networks")).not.toContain(id);
  expect(await filtered("Community reports")).not.toContain(id);
  expect(await status(act("claim", 0))).toBe(200);
  expect(await filtered("Unassigned")).not.toContain(id);
  expect(await filtered("Assigned to me")).toContain(id);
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
  expect(await status(act("provideContext", 3))).toBe(404);
  expect(
    await status(
      send({
        id,
        version: 3,
        action: "requestContext",
        reason: "Clarify timeline",
      })
    )
  ).toBe(200);
  expect(await status(act("requestContext", 4))).toBe(409);
  actor = subject;
  expect(await historyText("account")).toContain("Clarify timeline");
  expect(
    await status(
      send({
        id,
        version: 4,
        action: "provideContext",
        reason: "Private timeline",
      })
    )
  ).toBe(200);
  expect(await status(act("provideContext", 5))).toBe(409);
  actor = reporter;
  expect(await historyText("reports")).not.toContain("Private timeline");
  actor = second;
  expect(await filtered("Appeals")).toContain("Private timeline");
  expect(
    await status(
      send({ id, version: 5, action: "accept", reason: "Decision corrected" })
    )
  ).toBe(200);
  actor = subject;
  expect(await historyText("account")).toContain("Decision corrected");
  expect(await db.SafetyEvents.where({ caseId: id }).all()).toHaveLength(7);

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
  expect(notices.some((row) => row.safetyCaseId === removal.id)).toBe(true);
  expect(
    notices.every(
      (row) =>
        row.issuerId !== reporter && row._type === "MODERATION" && !row.postId
    )
  ).toBe(true);
});

test("message evidence needs membership and consent, is sealed and expires independently of the case", async () => {
  const conversationId = crypto.randomUUID();
  const original = process.env.SAFETY_EVIDENCE_KEY;
  process.env.SAFETY_EVIDENCE_KEY = crypto
    .randomUUID()
    .replaceAll("-", "")
    .repeat(2);
  try {
    await db.MessageConversations.create({ id: conversationId });
    await db.MessageConversationMembers.createAll(
      [reporter, subject].map((userId) => ({ userId, conversationId }))
    );
    const message = await db.Messages.select("id").create({
      conversationId,
      senderId: subject,
      creationSequence: 1,
      ciphertext: "encrypted fixture",
      iv: "iv",
    });
    const body = {
      kind: "message",
      id: message.id,
      category: "Spam",
      detail: "Bot activity",
      explanation: "",
      evidence: { consent: true, text: "selected local fixture" },
    };
    actor = second;
    expect(await status(send(body))).toBe(404);
    actor = reporter;
    expect(
      await status(
        send({ ...body, evidence: { ...body.evidence, consent: false } })
      )
    ).toBe(400);
    const sibling = await db.Messages.select("id").create({
      conversationId,
      senderId: subject,
      creationSequence: 2,
      ratchetIndex: 1,
      ciphertext: "encrypted neighbor",
      iv: "iv2",
    });
    const include = (id: string) => ({
      ...body,
      evidence: {
        ...body.evidence,
        context: [{ id, text: "chosen neighbor" }],
      },
    });
    expect(await status(send(include(message.id)))).toBe(404);
    expect(await status(send(include(crypto.randomUUID())))).toBe(404);
    const block = { blockerId: reporter, blockedId: subject };
    await db.Blocks.create(block);
    expect(
      await messageInteractionAllowed({
        conversationId,
        userId: reporter,
        messageId: message.id,
      })
    ).toBe(false);
    const result = await send(include(sibling.id)).finally(() =>
      db.Blocks.where(block).deleteAndCount()
    );
    expect(result.status).toBe(201);
    const { id } = await result.json();
    const read = () => send({ readEvidence: id });
    expect(await status(read())).toBe(403);
    const initial = await db.SafetyEvents.where({
      caseId: id,
      version: 0,
    }).first();
    expect(initial?.reason).toBeTruthy();
    expect(initial?.reason).not.toContain(body.evidence.text);
    actor = reviewer;
    expect(await status(read())).toBe(404);
    expect(
      await status(send({ action: "claim", version: 0, reason: "", id }))
    ).toBe(200);
    const response = await read();
    const disclosed = await response.json();
    expect(JSON.parse(disclosed.evidence)).toEqual({
      selected: body.evidence.text,
      context: [{ messageId: sibling.id, text: "chosen neighbor" }],
    });
    expect(initial?.reason).not.toContain("chosen neighbor");
    await expireSafetyEvidence(new Date(Date.now() + 31 * 86_400_000));
    const expired = await db.SafetyEvents.where({
      caseId: id,
      version: 0,
    }).first();
    expect(expired?.reason).toBe("");
    const empty = await read();
    expect(await empty.json()).toEqual({});
  } finally {
    if (original === undefined) {
      delete process.env.SAFETY_EVIDENCE_KEY;
    } else {
      process.env.SAFETY_EVIDENCE_KEY = original;
    }
    await db.MessageConversations.where({
      id: conversationId,
    }).deleteAndCount();
  }
});

test("independent restrictions expire at enforcement time and reversing one leaves the other intact", async () => {
  const restrict = async (category: string, detail: string) => {
    actor = reporter;
    const response = await send({
      kind: "account",
      id: subject,
      explanation: "",
      category,
      detail,
    });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    actor = reviewer;
    expect(
      await status(send({ id, version: 0, action: "claim", reason: "" }))
    ).toBe(200);
    expect(
      await status(
        send({
          id,
          version: 1,
          action: "restrictPosting",
          reason: "Publication policy",
        })
      )
    ).toBe(200);
    return id;
  };
  const first = await restrict("Scams and fraud", "Financial fraud");
  const other = await restrict("Harassment and bullying", "Targeted abuse");
  expect(await hasSafetyRestriction(subject, ["restrictPosting"])).toBe(true);
  expect(await hasSafetyRestriction(subject, ["restrictMessaging"])).toBe(
    false
  );
  expect(
    await hasSafetyRestriction(
      subject,
      ["restrictPosting"],
      new Date(Date.now() + 8 * 86_400_000)
    )
  ).toBe(false);
  const expiredAt = new Date(Date.now() + 8 * 86_400_000);
  const notices = await recordExpiredRestrictions(expiredAt);
  expect(notices.filter((n) => n.recipientId === subject)).toHaveLength(2);
  expect(await recordExpiredRestrictions(expiredAt)).toHaveLength(0);
  const reverse = async (id: string) => {
    actor = subject;
    expect(
      await status(
        send({ id, version: 3, action: "appeal", reason: "Please review" })
      )
    ).toBe(200);
    actor = second;
    expect(
      await status(
        send({ id, version: 4, action: "accept", reason: "Reversed" })
      )
    ).toBe(200);
  };
  await reverse(first);
  expect(await hasSafetyRestriction(subject, ["restrictPosting"])).toBe(true);
  await reverse(other);
  expect(await hasSafetyRestriction(subject, ["restrictPosting"])).toBe(false);
});

test("assignment, internal notes and reopening are scoped and versioned", async () => {
  actor = reporter;
  const submitted = await send({
    kind: "account",
    id: subject,
    category: "Privacy",
    detail: "Doxxing",
    explanation: "",
  });
  expect(submitted.status).toBe(201);
  const { id } = await submitted.json();
  const act = (action: string, version: number, reason: string) =>
    status(send({ id, action, version, reason }));
  actor = reviewer;
  expect(await act("assign", 0, subject)).toBe(400);
  expect(await act("assign", 0, moderator)).toBe(200);
  expect(await act("dismiss", 1, "Other assignee")).toBe(403);
  actor = moderator;
  expect(await act("restrictPosting", 1, "Insufficient privilege")).toBe(403);
  expect(await act("assign", 1, reviewer)).toBe(200);
  actor = reviewer;
  expect(await act("note", 2, "staff only")).toBe(200);
  expect(await act("note", 2, "duplicate")).toBe(409);
  const queue = await GET(new Request(`${url}?view=queue`));
  expect(await queue.text()).toContain("staff only");
  actor = reporter;
  const history = await GET(new Request(`${url}?view=reports`));
  expect(await history.text()).not.toContain("staff only");
  actor = reviewer;
  expect(await act("dismiss", 3, "Insufficient context")).toBe(200);
  expect(await act("reopen", 4, "New context")).toBe(200);
  const current = await db.SafetyCases.where({ id }).first();
  expect(current?.status).toBe("pending");
  expect(current?.assignedTo).toBeNull();
});

test("a moderator can review a sealed post excerpt after edits, with no excerpt in queue results", async () => {
  const previous = process.env.SAFETY_EVIDENCE_KEY;
  process.env.SAFETY_EVIDENCE_KEY = crypto
    .randomUUID()
    .replaceAll("-", "")
    .repeat(2);
  try {
    const original = "original public text for review";
    const post = await db.Posts.select("id").create({
      content: original,
      userId: subject,
    });
    actor = reporter;
    const response = await send({
      kind: "post",
      id: post.id,
      category: "Spam",
      detail: "Bot activity",
      explanation: "",
    });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    await db.Posts.where({ id: post.id }).updateAndCount({ content: "edited" });
    actor = moderator;
    const queue = await GET(new Request(`${url}?view=queue`));
    expect(await queue.text()).not.toContain(original);
    expect(
      await status(send({ action: "claim", id, version: 0, reason: "" }))
    ).toBe(200);
    const evidence = await send({ readEvidence: id });
    expect(await evidence.json()).toMatchObject({ evidence: original });
    actor = reporter;
    expect(await status(send({ readEvidence: id }))).toBe(403);
  } finally {
    if (previous === undefined) {
      delete process.env.SAFETY_EVIDENCE_KEY;
    } else {
      process.env.SAFETY_EVIDENCE_KEY = previous;
    }
  }
});

test("local external decisions apply to guest and signed-in candidates and restore independently", async () => {
  const did = `did:web:${crypto.randomUUID()}.test`;
  const uri = `at://${did}/app.bsky.feed.post/3kvkxzvblbs2b`;
  const sibling = `at://${did}/app.bsky.feed.post/3kvkxzvblbs2c`;
  const ids = [did, uri, sibling, "did:web:unrelated.test"];
  await db.ExternalPosts.create({
    id: uri,
    authorId: did,
    source: "bluesky",
    uri,
  });
  try {
    await db.ExternalAuthors.create({
      did,
      handle: "example.test",
      displayName: "Test",
    });
    const hide = async (kind: string, target: string) => {
      actor = reporter;
      const result = await send({
        kind,
        id: target,
        category: "Spam",
        detail: "Bot activity",
        explanation: "",
      });
      expect(result.status).toBe(201);
      const { id } = await result.json();
      const change = (action: string, version: number) =>
        status(send({ action, version, id, reason: "Spam policy" }));
      actor = moderator;
      expect(await change("claim", 0)).toBe(200);
      expect(await change("hideLocal", 1)).toBe(403);
      expect(await change("release", 1)).toBe(200);
      actor = reviewer;
      expect(await change("claim", 2)).toBe(200);
      expect(await change("hideLocal", 3)).toBe(200);
      return change;
    };
    const comment = await db.ExternalComments.select("id").create({
      userId: subject,
      externalPostId: uri,
      requestId: crypto.randomUUID(),
      content: "Local reply",
    });
    actor = reporter;
    const local = await send({
      kind: "externalReply",
      id: comment.id,
      category: "Spam",
      detail: "Other spam",
      explanation: "",
    });
    expect(local.status).toBe(201);
    const reported = await local.json();
    expect(
      await db.SafetyCases.select("subjectId", "target")
        .where({ id: reported.id })
        .first()
    ).toEqual({ subjectId: subject, target: `externalReply:${comment.id}` });
    const post = await hide("external", uri);
    expect(await hiddenExternalTargets(ids)).toEqual(new Set([uri]));
    const author = await hide("did", did);
    expect(await hiddenExternalTargets(ids)).toEqual(
      new Set([uri, sibling, did])
    );
    expect(await post("restoreLocal", 4)).toBe(200);
    expect(await hiddenExternalTargets(ids)).toEqual(
      new Set([uri, sibling, did])
    );
    expect(await author("restoreLocal", 4)).toBe(200);
    expect(await hiddenExternalTargets(ids)).toEqual(new Set());
  } finally {
    await db.ExternalAuthors.where({ did }).deleteAndCount();
    await db.ExternalPosts.where({ uri }).deleteAndCount();
  }
});

test("private community targets require membership and urgent reports notify an eligible reviewer once", async () => {
  const community = await db.Communities.create({
    _type: "PRIVATE",
    slug: `safety${crypto.randomUUID().replaceAll("-", "")}`,
    name: "Private fixture",
    description: "Fixture",
    ownerId: subject,
  });
  const communityId = community.id;
  const room = await db.CommunityChatRooms.create({
    communityId,
    creatorId: subject,
    kind: "CHANNEL",
    channelType: "TEXT",
    name: "general",
    slug: "general",
    nextSequence: 1n,
  });
  const chat = await db.CommunityChatMessages.create({
    roomId: room.id,
    senderId: subject,
    sequence: 1n,
    changeSequence: 1n,
    payload: { type: "text", content: "Test" },
  });
  const post = await db.Posts.create({
    communityId,
    userId: subject,
    content: "Test",
  });
  const comment = await db.Comments.create({
    postId: post.id,
    userId: subject,
    content: "Reply",
  });
  const nested = await db.Comments.create({
    postId: post.id,
    userId: subject,
    parentId: comment.id,
    rootId: comment.id,
    content: "Nested",
  });
  const targets = [
    ["community", communityId],
    ["chat", chat.id],
    ["communityPost", post.id],
    ["reply", nested.id],
  ];
  const submitTargets = () =>
    Promise.all(
      targets.map(([kind, id]) =>
        status(
          send({
            kind,
            id,
            category: "Spam",
            detail: "Other spam",
            explanation: "",
          })
        )
      )
    );
  actor = reporter;
  expect(await submitTargets()).toEqual([404, 404, 404, 404]);
  await db.CommunityMembers.create({
    communityId,
    userId: reporter,
    status: "ACTIVE",
  });
  expect(await submitTargets()).toEqual([201, 201, 201, 201]);
  const gust = await db.Posts.create({
    userId: subject,
    content: "Gust",
    isGust: true,
  });
  const urgent = {
    kind: "post",
    id: gust.id,
    category: "Threats and violence",
    detail: "Threats or incitement",
    explanation: "Never put this in push",
  };
  const notices = () =>
    db.Notifications.select("id")
      .where({ recipientId: reviewer, _type: "MODERATION" })
      .all();
  const before = await notices();
  expect(await status(send(urgent))).toBe(201);
  expect(await status(send(urgent))).toBe(200);
  expect(await notices()).toHaveLength(before.length + 1);
  actor = reviewer;
  const queue = await GET(
    new Request(`${url}?view=queue&filter=High%20priority`)
  );
  expect(await queue.text()).toContain(`gust:${gust.id}`);
});

test("locking replies blocks actual comments until independent appeal restoration", async () => {
  const { createComment } =
    await import("@/components/comments/data/comment-service");
  const post = await db.Posts.create({ userId: subject, content: "Thread" });
  const { threadStreamContent } =
    await import("@/lib/posts/thread-stream-policy");
  const response = await db.Posts.create({
    content: "Earlier response",
    userId: reporter,
    parentPostId: post.id,
    rootPostId: post.id,
  });
  const readResponse = () => threadStreamContent(response, reporter, false);
  actor = reporter;
  const result = await send({
    kind: "post",
    id: post.id,
    category: "Spam",
    detail: "Other spam",
    explanation: "",
  });
  const { id } = await result.json();
  const act = (action: string, version: number) =>
    status(send({ action, version, id, reason: "Spam policy" }));
  actor = reviewer;
  expect(await act("claim", 0)).toBe(200);
  expect(await act("lockReplies", 1)).toBe(200);
  expect(await readResponse()).toMatchObject({
    threadReplyRestriction: "Replies are locked for this post.",
  });
  const reply = () =>
    createComment({ postId: post.id, content: "Reply", userId: reporter });
  await expect(reply()).rejects.toThrow("Replies are locked");
  actor = subject;
  expect(await act("appeal", 2)).toBe(200);
  await expect(reply()).rejects.toThrow("Replies are locked");
  actor = second;
  expect(await act("accept", 3)).toBe(200);
  expect(await readResponse()).toMatchObject({ threadReplyRestriction: null });
  const { requireOpenReplies } =
    await import("@/lib/moderation/post-enforcement");
  await expect(
    prisma.transaction((tx) => requireOpenReplies(tx, post.id, post.userId))
  ).resolves.toMatchObject({ moderated: false });
});

test("reversing a sensitive label preserves an independent removal", async () => {
  const post = await db.Posts.create({ userId: subject, content: "Fixture" });
  const decide = async (category: string, detail: string, action: string) => {
    actor = reporter;
    const response = await send({
      kind: "post",
      id: post.id,
      category,
      detail,
      explanation: "",
    });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    actor = reviewer;
    const act = (next: string, version: number) =>
      status(send({ action: next, id, version, reason: "Policy" }));
    expect(await act("claim", 0)).toBe(200);
    expect(await act(action, 1)).toBe(200);
    return act;
  };
  const label = await decide(
    "Sexual content",
    "Unwanted sexual content",
    "sensitive"
  );
  await decide("Spam", "Other spam", "remove");
  const state = () =>
    db.Posts.select("explicitContent", "moderated")
      .where({ id: post.id })
      .first();
  expect(await state()).toEqual({ explicitContent: true, moderated: true });
  actor = subject;
  expect(await label("appeal", 2)).toBe(200);
  actor = second;
  expect(await label("accept", 3)).toBe(200);
  expect(await state()).toEqual({ explicitContent: false, moderated: true });
});

async function queueText() {
  const response = await GET(new Request(`${url}?view=queue`));
  return response.text();
}

test("specialist escalation survives claim and release and cannot be reassigned to routine staff", async () => {
  actor = reporter;
  const submission = await send({
    kind: "account",
    id: subject,
    category: "Other",
    detail: "Other concern",
    explanation: "",
  });
  expect(submission.status).toBe(201);
  const { id } = await submission.json();
  const act = (action: string, version: number, reason = "specialist") =>
    status(send({ id, action, version, reason }));
  actor = moderator;
  expect(await act("claim", 0)).toBe(200);
  expect(await act("escalate", 1)).toBe(200);
  actor = reviewer;
  expect(await act("claim", 2)).toBe(200);
  expect(await act("assign", 3, moderator)).toBe(403);
  expect(await act("release", 3)).toBe(200);
  const released = await db.SafetyCases.where({ id }).first();
  expect(released?.status).toBe("escalated");
  actor = moderator;
  expect(await queueText()).not.toContain(id);
  expect(await act("claim", 4)).toBe(403);
});

test("escalated appeals leave the reviewer queue and preserve private handoff notes", async () => {
  actor = reporter;
  const submission = await send({
    kind: "account",
    id: subject,
    category: "Misleading information",
    detail: "False claims",
    explanation: "",
  });
  expect(submission.status).toBe(201);
  const { id } = await submission.json();
  const act = (action: string, version: number, reason = "policy") =>
    status(send({ id, action, version, reason }));
  actor = moderator;
  expect(await act("claim", 0)).toBe(200);
  expect(await act("warn", 1)).toBe(200);
  actor = subject;
  expect(await act("appeal", 2)).toBe(200);
  actor = second;
  expect(await queueText()).toContain(id);
  expect(await act("escalateAppeal", 3, "internal handoff")).toBe(200);
  expect(await queueText()).not.toContain(id);
  expect(await act("accept", 4)).toBe(403);
  actor = subject;
  expect(await historyText("account")).not.toContain("internal handoff");
  actor = reviewer;
  expect(await queueText()).toContain("internal handoff");
  expect(await act("accept", 4)).toBe(200);
});

test("a sensitive decision survives deletion and enforces the appeal deadline without leaking evidence", async () => {
  const post = await db.Posts.create({ userId: subject, content: "fixture" });
  actor = moderator;
  const submitted = await send({
    kind: "post",
    id: post.id,
    category: "Child safety",
    detail: "Other child safety concerns",
    explanation: "restricted context",
  });
  expect(submitted.status).toBe(201);
  const { id } = await submitted.json();
  const act = (action: string, version: number) =>
    status(send({ id, action, version, reason: "Policy review" }));
  try {
    actor = reviewer;
    expect(await act("claim", 0)).toBe(200);
    expect(await act("warn", 1)).toBe(200);
    await db.Posts.where({ id: post.id }).deleteAndCount();
    await db.SafetyCases.where({ id }).updateAndCount({
      decidedAt: toPrismaDateTime(new Date(Date.now() - 31 * 86_400_000)),
    });
    actor = subject;
    expect(await act("appeal", 2)).toBe(409);
    const history = await historyText("account");
    expect(history).toContain(id);
    expect(history).not.toContain("restricted context");
    await db.SafetyCases.where({ id }).updateAndCount({
      decidedAt: toPrismaDateTime(new Date()),
    });
    expect(await act("appeal", 2)).toBe(200);
    actor = second;
    expect(await queueText()).not.toContain(id);
    expect(await act("accept", 3)).toBe(403);
    actor = reviewer;
    expect(await act("accept", 3)).toBe(403);
    actor = moderator;
    expect(await act("dismiss", 3)).toBe(404);
  } finally {
    await db.SafetyCases.where({ id }).deleteAndCount();
  }
});

const reportPost = ({ id }: { id: string }) =>
  send({
    kind: "post",
    id,
    category: "Spam",
    detail: "Other spam",
    explanation: "",
  });

test("concurrent reports enforce the rolling quota but leave prior receipts available and posts untouched", async () => {
  const posts = await Promise.all(
    Array.from({ length: 21 }, () =>
      db.Posts.select("id").create({ userId: subject, content: "fixture" })
    )
  );
  actor = second;
  try {
    const responses = await Promise.all(posts.map(reportPost));
    expect(
      responses.filter((response) => response.status === 201)
    ).toHaveLength(20);
    expect(
      responses.filter((response) => response.status === 429)
    ).toHaveLength(1);
    const index = responses.findIndex((response) => response.status === 201);
    const original = await responses[index].json();
    const retry = await reportPost(posts[index]);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(original);
    const current = await db.Posts.select("moderated")
      .where((p) => p.id.in(posts.map((post) => post.id)))
      .all();
    expect(current).toHaveLength(21);
    expect(current.every((post) => !post.moderated)).toBe(true);
  } finally {
    await db.SafetyCases.where({ reporterId: second }).deleteAndCount();
    await db.Posts.where((p) =>
      p.id.in(posts.map((post) => post.id))
    ).deleteAndCount();
  }
});

test("only administrators can change staff roles, revoke sessions and restore platform access", async () => {
  const id = crypto.randomUUID();
  await db.Users.create({ id, username: id, displayName: "staff fixture" });
  const post = await db.Posts.create({
    userId: id,
    content: "Hidden until reinstatement",
  });
  const gust = await db.Posts.create({
    userId: id,
    content: "Gust",
    isGust: true,
  });
  const quote = await db.Posts.create({
    userId: reporter,
    content: "Quote",
    parentPostId: post.id,
  });
  async function checkVisibility(expected: boolean) {
    await Promise.all(
      ["", reporter].map(async (viewer) => {
        const rows = await getPostDataQuery(prisma.orm, viewer)
          .where((p) => p.id.in([post.id, gust.id, quote.id]))
          .all();
        expect(rows.length).toBe(expected ? 3 : 0);
        expect(
          Boolean(
            await getUserDataQuery(prisma.orm, viewer).where({ id }).first()
          )
        ).toBe(expected);
        expect(Boolean(await findVisiblePost(post.id, viewer))).toBe(expected);
      })
    );
  }
  const changeRole = (manage: string, version: number) =>
    status(send({ manage, id, version, reason: "policy fixture" }));
  const directory = () =>
    GET(new Request(`${url}?view=management&username=${id}`));
  try {
    actor = moderator;
    expect(await status(directory())).toBe(403);
    expect(await changeRole("safety_moderator", 0)).toBe(403);
    actor = reviewer;
    expect(await changeRole("admin", 0)).toBe(400);
    expect(
      await status(
        send({ manage: "suspend", id: reviewer, version: 0, reason: "test" })
      )
    ).toBe(403);
    expect(await changeRole("safety_moderator", 0)).toBe(200);
    actor = id;
    expect(await status(GET(new Request(`${url}?view=queue`)))).toBe(200);
    actor = reviewer;
    const assigned = await db.SafetyCases.create({
      assignedTo: id,
      status: "reviewing",
      target: `account:${subject}`,
      category: "Other",
      detail: "Other concern",
      explanation: "",
    });
    expect(await changeRole("safety_reviewer", 1)).toBe(200);
    expect(
      await db.SafetyCases.where({ id: assigned.id }).first()
    ).toMatchObject({ version: 1, assignedTo: null, status: "pending" });
    expect(
      await db.SafetyEvents.where({ caseId: assigned.id }).first()
    ).toMatchObject({ actorId: reviewer, action: "release" });
    await db.SafetyCases.where({ id: assigned.id }).deleteAndCount();
    expect(await changeRole("user", 2)).toBe(200);
    await db.Sessions.create({
      userId: id,
      token: crypto.randomUUID(),
      expiresAt: toPrismaDateTime(new Date(Date.now() + 86_400_000)),
    });
    await checkVisibility(true);
    const attempts = await Promise.all([
      changeRole("suspend", 3),
      changeRole("suspend", 3),
    ]);
    expect(attempts.toSorted()).toEqual([200, 409]);
    await checkVisibility(false);
    expect(await db.Posts.where({ id: post.id }).first()).toMatchObject({
      content: "Hidden until reinstatement",
    });
    expect(await db.Sessions.where({ userId: id }).first()).toBeNull();
    actor = id;
    expect(await status(GET(new Request(url)))).toBe(401);
    actor = reviewer;
    expect(await changeRole("reinstate", 4)).toBe(200);
    await checkVisibility(true);
    const response = await directory();
    const result = await response.json();
    expect(result.accounts[0]).toMatchObject({
      role: "user",
      banned: false,
      safetyVersion: 5,
    });
    expect(result.changes).toHaveLength(5);
    expect(await db.Blocks.where({ blockedId: id }).first()).toBeNull();
  } finally {
    await db.Posts.where((p) =>
      p.id.in([quote.id, post.id, gust.id])
    ).deleteAndCount();
    await db.SafetyAdminEvents.where({ userId: id }).deleteAndCount();
    await db.Users.where({ id }).deleteAndCount();
  }
});

test("community review uses current membership and excludes platform, sensitive and unrelated community cases", async () => {
  const id = crypto.randomUUID();
  const group = await db.Communities.create({
    name: "Scope",
    slug: `scope${id}`,
    description: "fixture",
    ownerId: subject,
  });
  const communityId = group.id;
  await db.Users.create({ id, username: id, displayName: "Scoped moderator" });
  const post = await db.Posts.create({
    userId: subject,
    communityId,
    content: "fixture",
  });
  const submitCase = (category: string, detail: string) =>
    send({
      kind: "communityPost",
      id: post.id,
      category,
      detail,
      explanation: "private explanation",
    });
  try {
    actor = moderator;
    const reportResponse = await submitCase("Spam", "Other spam");
    expect(reportResponse.status).toBe(201);
    const reportCase = await reportResponse.json();
    const sensitiveResponse = await submitCase(
      "Child safety",
      "Other child safety concerns"
    );
    expect(sensitiveResponse.status).toBe(201);
    const sensitive = await sensitiveResponse.json();
    const action = (key: string, version: number, name: string) =>
      status(
        send({ id: key, version, action: name, reason: "Community rule" })
      );
    actor = id;
    expect(await action(reportCase.id, 0, "claim")).toBe(403);
    await db.CommunityMembers.create({
      userId: id,
      communityId,
      status: "ACTIVE",
      role: "MODERATOR",
    });
    const result = await GET(new Request(`${url}?view=queue`));
    const page = await result.json();
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({
      id: reportCase.id,
      communityName: "Scope",
      communityOnly: true,
    });
    expect(JSON.stringify(page)).not.toContain("private explanation");
    expect(await action(sensitive.id, 0, "claim")).toBe(403);
    expect(await action(reportCase.id, 0, "claim")).toBe(200);
    expect(await action(reportCase.id, 1, "restrictPosting")).toBe(403);
    await db.CommunityMembers.where({ userId: id, communityId }).updateAndCount(
      { role: "MEMBER" }
    );
    expect(await action(reportCase.id, 1, "remove")).toBe(403);
    expect(await status(send({ readEvidence: reportCase.id }))).toBe(403);
    await db.CommunityMembers.where({ userId: id, communityId }).updateAndCount(
      { role: "MODERATOR" }
    );
    const sanction = await db.CommunityChatSanctions.create({
      communityId,
      userId: id,
      actorId: subject,
      kind: "BAN",
    });
    expect(await status(GET(new Request(`${url}?view=queue`)))).toBe(403);
    expect(await action(reportCase.id, 1, "remove")).toBe(403);
    await db.CommunityChatSanctions.where({ id: sanction.id }).deleteAndCount();
    expect(await action(reportCase.id, 1, "remove")).toBe(200);
    expect(
      await db.Posts.select("moderated").where({ id: post.id }).first()
    ).toEqual({ moderated: true });
  } finally {
    await db.SafetyCases.where({ communityId }).deleteAndCount();
    await db.Communities.where({ id: communityId }).deleteAndCount();
    await db.Users.where({ id }).deleteAndCount();
  }
});

test("World replies resolve the local author, reject missing targets and support moderator review", async () => {
  const storyKey = "f".repeat(64);
  const reply = await db.WorldEddie.select("id").create({
    storyKey,
    userId: subject,
    requestId: crypto.randomUUID(),
    content: "Reported reply",
  });
  const body = {
    kind: replyReportKind(reply.id, `world:${storyKey}`),
    id: reply.id,
    category: "Spam",
    detail: "Other spam",
    explanation: "",
  };
  expect(body.kind).toBe("worldReply");
  const reader = crypto.randomUUID();
  await db.Users.create({
    id: reader,
    username: reader,
    displayName: reader,
    role: "user",
  });
  try {
    actor = reader;
    expect(await status(send({ ...body, id: crypto.randomUUID() }))).toBe(404);
    const result = await send(body);
    expect(result.status).toBe(201);
    const { id } = await result.json();
    expect(
      await db.SafetyCases.select("subjectId", "target").where({ id }).first()
    ).toEqual({ subjectId: subject, target: `worldReply:${reply.id}` });
    actor = moderator;
    const queue = await GET(new Request(`${url}?view=queue&kind=worldReply`));
    expect(queue.status).toBe(200);
    expect(await queue.text()).toContain(id);
  } finally {
    await db.SafetyCases.where({ reporterId: reader }).deleteAndCount();
    await db.Users.where({ id: reader }).deleteAndCount();
  }
});

test("the moderation queue keeps Mastodon posts, actors and replies separate from local Eddies", async () => {
  const post = `${mastodonActor}/statuses/42`;
  const reply = `${mastodonActor}/statuses/43`;
  const uuid = crypto.randomUUID();
  const reader = crypto.randomUUID();
  await db.Users.create({
    id: reader,
    username: reader,
    displayName: "Fixture reporter",
  });
  await db.ExternalPosts.create({
    id: uuid,
    authorId: mastodonActor,
    source: "mastodon",
    uri: post,
  });
  try {
    const comment = await db.ExternalComments.select("id").create({
      userId: subject,
      externalPostId: uuid,
      requestId: crypto.randomUUID(),
      content: "An ASM Eddie",
    });
    actor = reader;
    const targets = [
      ["external", post, post],
      [replyReportKind(reply, post), reply, reply],
      ["did", mastodonActor, mastodonActor],
      [
        replyReportKind(comment.id, post),
        comment.id,
        `externalReply:${comment.id}`,
      ],
    ];
    const results = await Promise.all(
      targets.map(async ([kind, key, target]) => {
        const report = await send({
          kind,
          id: key,
          category: "Spam",
          detail: "Other spam",
          explanation: "",
        });
        expect(report.status).toBe(201);
        const { id } = await report.json();
        const row = await db.SafetyCases.select("target", "subjectId")
          .where({ id })
          .first();
        expect(row).toEqual({
          target,
          subjectId: key === comment.id ? subject : null,
        });
        return id;
      })
    );
    expect(new Set(results).size).toBe(4);
  } finally {
    await db.SafetyCases.where({ reporterId: reader }).deleteAndCount();
    await db.Users.where({ id: reader }).deleteAndCount();
    await db.ExternalPosts.where({ id: uuid }).deleteAndCount();
  }
});
