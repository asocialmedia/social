import { describe, expect, test } from "bun:test";

import { nearbyMessageText, SafetyWorkflow, validReason } from "./safety";

describe("Safety reports", () => {
  test("category and detail must match the context", () => {
    expect(validReason("post", "Community rules", "Rule violation")).toBe(
      false
    );
    expect(validReason("chat", "Community rules", "Rule violation")).toBe(true);
    expect(validReason("account", "Spam", "Doxxing")).toBe(false);
    expect(validReason("account", "constructor", "toString")).toBe(false);
  });
  test.each([true, false])(
    "selected text inclusion requires consent %s",
    async (consent) => {
      const submitted: object[] = [];
      const flow = new SafetyWorkflow(
        (_, body) => {
          if (body) {
            submitted.push(body);
          }
          if (submitted.length === 1) {
            throw new Error("offline");
          }
          return { id: "reference" };
        },
        () => {},
        () => {}
      );
      const press = (label: string) => {
        const button = flow
          .screen()
          .controls.find((item) => item.label === label);
        if (!button) {
          throw new Error(`Missing ${label}`);
        }
        return button.press();
      };
      flow.start({
        kind: "message",
        label: "Message",
        id: "message1",
        evidence: "private text",
      });
      flow.screen().select?.("Spam");
      press("Continue");
      flow.screen().select?.("Bot activity");
      press("Review");
      expect(submitted).toHaveLength(0);
      if (consent) {
        press("I consent to share this text");
      }
      await Promise.all([press("Submit report"), press("Submit report")]);
      expect(submitted).toHaveLength(1);
      expect(flow.error).toBeTruthy();
      expect(flow.screen().title).not.toBe("Report received");
      await press("Submit report");
      expect(flow.screen().title).toBe("Report received");
      expect(submitted[1]).toEqual(submitted[0]);
      expect(JSON.stringify(submitted).includes("private text")).toBe(consent);
    }
  );
});

test("block requires confirmation, ignores repeated taps and waits for acceptance", async () => {
  const bodies: object[] = [];
  const flow = new SafetyWorkflow(
    (path, body) => {
      expect(path).toBe("/api/messages/blocks");
      if (body) {
        bodies.push(body);
      }
      return { ok: bodies.length > 1 };
    },
    () => {},
    () => {}
  );
  const target = {
    kind: "post",
    label: "Post text",
    id: "post",
    authorId: "peer",
    account: { username: "river", displayName: "River Lane" },
  };
  flow.start(target, true);
  expect(flow.screen().confirmation?.title).toBe("Block @river?");
  expect(bodies).toHaveLength(0);
  const confirm = flow.screen().controls[0].press;
  await Promise.all([confirm(), confirm()]);
  expect(flow.error).toBeTruthy();
  expect(flow.screen().confirmation?.mode).toBe("block");
  expect(bodies).toEqual([{ userId: "peer" }]);
  await confirm();
  flow.start({ ...target }, true);
  expect(flow.screen().confirmation?.mode).toBe("blocked");
});
test("changing the selected message resets consent and the explanation", () => {
  const flow = new SafetyWorkflow(
    () => ({}),
    () => {},
    () => {}
  );
  const target = { kind: "message", id: "a", label: "Message", evidence: "A" };
  flow.start(target);
  flow.screen().select?.("Spam");
  flow
    .screen()
    .controls.find((c) => c.label === "Continue")
    ?.press();
  flow.setNote("private");
  flow.screen().select?.("Bot activity");
  flow
    .screen()
    .controls.find((c) => c.label === "Review")
    ?.press();
  flow
    .screen()
    .controls.find((c) => c.label === "I consent to share this text")
    ?.press();
  flow.start({ ...target });
  expect(flow.note).toBe("private");
  flow.start({ ...target, id: "b", evidence: "B" });
  expect(flow.note).toBe("");
  expect(flow.screen().selected).toBeFalsy();
  flow.screen().select?.("Spam");
  flow
    .screen()
    .controls.find((c) => c.label === "Continue")
    ?.press();
  flow.screen().select?.("Bot activity");
  flow
    .screen()
    .controls.find((c) => c.label === "Review")
    ?.press();
  expect(
    flow
      .screen()
      .controls.some((c) => c.label === "I consent to share this text")
  ).toBe(true);
});

test("back navigation returns to the selected reason without sending a report", () => {
  let closed = 0;
  const flow = new SafetyWorkflow(
    () => {
      throw new Error("unexpected request");
    },
    () => {},
    () => {
      closed += 1;
    }
  );
  flow.start({ kind: "post", id: "local", label: "Post" });
  flow.screen().select?.("Spam");
  flow
    .screen()
    .controls.find((c) => c.label === "Continue")
    ?.press();
  flow.screen().select?.("Other spam");
  flow
    .screen()
    .controls.find((c) => c.label === "Review")
    ?.press();
  flow.back();
  expect(flow.screen().selected).toBe("Other spam");
  flow.back();
  expect(flow.screen().selected).toBe("Spam");
  flow.back();
  expect(closed).toBe(1);
});

test("only explicitly included neighboring text leaves the device", async () => {
  const sent: object[] = [];
  const flow = new SafetyWorkflow(
    (_, body) => {
      if (body) {
        sent.push(body);
      }
      return { id: "receipt" };
    },
    () => {},
    () => {}
  );
  const rows = ["before", "current", "after"].map((id) => ({
    id,
    senderId: "sender",
  }));
  const nearby = nearbyMessageText(rows, "current", (id) => `${id} text`);
  expect(nearby).toHaveLength(2);
  flow.start({
    kind: "message",
    id: "current",
    label: "Message",
    evidence: "selected",
    nearby,
  });
  const press = (label: string) =>
    flow
      .screen()
      .controls.find((control) => control.label === label)
      ?.press();
  flow.screen().select?.("Spam");
  press("Continue");
  flow.screen().select?.("Bot activity");
  press("Review");
  press("I consent to share this text");
  press("Include previous message");
  await press("Submit report");
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(sent)).not.toContain("after text");
  expect(sent[0]).toMatchObject({
    evidence: {
      consent: true,
      text: "selected",
      context: [{ id: "before", text: "before text" }],
    },
  });
  expect(
    nearbyMessageText(
      [
        { ...rows[0], senderId: "other" },
        rows[1],
        { ...rows[2], expiresAt: "soon" },
      ],
      "current",
      (id) => id
    )
  ).toEqual([]);
});

test("profile checks the outgoing block before offering an explicit unblock", async () => {
  const calls: string[] = [];
  const states: boolean[] = [];
  const flow = new SafetyWorkflow(
    (path, _, method) => {
      calls.push(method ?? "GET");
      expect(path).toBe("/api/messages/blocks/peer");
      return method === "DELETE" ? { ok: true } : { blocked: true };
    },
    () => {},
    () => {}
  );
  flow.start(
    {
      id: "peer",
      kind: "account",
      authorId: "peer",
      label: "@peer",
      onProfileBlockChange: (_, active) => states.push(active),
    },
    true
  );
  await Bun.sleep(0);
  expect(calls).toEqual(["GET"]);
  expect(flow.screen().confirmation?.mode).toBe("unblock");
  await flow.screen().controls[0].press();
  expect(states).toEqual([true, false]);
  expect(calls).toEqual(["GET", "DELETE"]);
  expect(flow.screen().title).toBe("Account unblocked");
});

test("leaving after a community report requires separate confirmation and a verified membership response", async () => {
  let attempts = 0;
  let left = false;
  const flow = new SafetyWorkflow(
    (path, body, method) => {
      if (path === "/api/safety") {
        expect(body).not.toHaveProperty("membership");
        return { id: "receipt" };
      }
      expect(method).toBe("DELETE");
      expect(path).toBe("/api/communities/river/membership");
      attempts += 1;
      return { membership: attempts === 1 ? { status: "ACTIVE" } : null };
    },
    () => {},
    () => {}
  );
  flow.start({
    kind: "community",
    label: "River",
    id: "stable",
    membership: {
      slug: "river",
      onLeave: () => {
        left = true;
      },
    },
  });
  const press = (label: string) => {
    const entry = flow.screen().controls.find((item) => item.label === label);
    if (!entry) {
      throw new Error(label);
    }
    return entry.press();
  };
  flow.screen().select?.("Community rules");
  press("Continue");
  flow.screen().select?.("Rule violation");
  press("Review");
  await press("Submit report");
  press("Leave community");
  flow.back();
  expect(flow.screen().title).toBe("Report received");
  expect(attempts).toBe(0);
  press("Leave community");
  await press("Confirm leave");
  expect(left).toBe(false);
  expect(flow.error).toBeTruthy();
  await press("Confirm leave");
  expect(left).toBe(true);
});

test("queue navigation is separate from case actions and keeps the selected view", async () => {
  const requests: string[] = [];
  const flow = new SafetyWorkflow(
    (path) => {
      requests.push(path);
      return {
        staff: true,
        rows: [
          {
            id: "case",
            version: 1,
            category: "Spam",
            target: "post:fixture",
            status: "pending",
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
      };
    },
    () => {},
    () => {}
  );
  await flow.history();
  expect(flow.screen().queues).toHaveLength(0);
  await flow
    .screen()
    .navigation?.find((c) => c.label === "Review queue")
    ?.press();
  await flow
    .screen()
    .queues?.find((c) => c.label === "Assigned to me")
    ?.press();
  expect(flow.screen().filter).toBe("Assigned to me");
  expect(requests.at(-1)).toContain("filter=Assigned%20to%20me");
  flow
    .screen()
    .controls.find((c) => c.row)
    ?.press();
  expect(flow.screen().summary?.target).toBe("post:fixture");
  flow.back();
  expect(flow.screen().queues?.find((c) => c.primary)?.label).toBe(
    "Assigned to me"
  );
});

test("report header tracks the target and step without disclosing evidence", () => {
  const flow = new SafetyWorkflow(
    () => ({}),
    () => {},
    () => {}
  );
  flow.start({
    kind: "message",
    label: "Message from River",
    id: "selected",
    evidence: "private",
  });
  expect(flow.screen()).toMatchObject({
    step: 1,
    title: "Report private message",
    preview: "Message from River",
  });
  flow.screen().select?.("Spam");
  flow
    .screen()
    .controls.find((c) => c.primary)
    ?.press();
  expect(flow.screen().step).toBe(2);
  flow.screen().select?.("Bot activity");
  flow
    .screen()
    .controls.find((c) => c.primary)
    ?.press();
  expect(flow.screen()).toMatchObject({
    step: 3,
    preview: "Message from River",
  });
});

test("admin account actions require a reason, confirmation and a versioned server acknowledgment", async () => {
  const sent: object[] = [];
  const flow = new SafetyWorkflow(
    (path, body) => {
      if (body) {
        sent.push(body);
        return { ok: sent.length > 1 };
      }
      if (path.includes("management")) {
        return {
          changes: [
            {
              action: "safety_moderator",
              reason: "Community support",
              createdAt: "2026-12-19T00:00:00Z",
            },
          ],
          accounts: [
            {
              id: "river-id",
              username: "river",
              displayName: "River",
              role: "user",
              safetyVersion: 7,
              banned: false,
            },
          ],
        };
      }
      return { staff: true, admin: true, rows: [] };
    },
    () => {},
    () => {}
  );
  await flow.history();
  await flow
    .screen()
    .navigation?.find((c) => c.label === "Administration")
    ?.press();
  await flow
    .screen()
    .controls.find((c) => c.managed)
    ?.press();
  expect(flow.screen().identity?.username).toBe("river");
  expect(flow.screen().activity?.[0]?.reason).toBe("Community support");
  expect(
    flow.screen().controls.find((c) => c.managementAction === "suspend")?.hint
  ).toContain("sign-in");
  flow
    .screen()
    .controls.find((c) => c.label === "Suspend platform access")
    ?.press();
  expect(flow.screen().controls.some((c) => c.label === "Confirm change")).toBe(
    false
  );
  flow.setNote("Platform spam policy");
  const confirm = flow
    .screen()
    .controls.find((c) => c.label === "Confirm change");
  await confirm?.press();
  expect(flow.error).toBeTruthy();
  expect(sent).toEqual([
    {
      id: "river-id",
      manage: "suspend",
      version: 7,
      reason: "Platform spam policy",
    },
  ]);
  await confirm?.press();
  expect(flow.screen().title).toBe("Account updated");
});

test("community moderation offers only local decisions and escalation", async () => {
  const flow = new SafetyWorkflow(
    () => ({
      staff: true,
      communityOnly: true,
      rows: [
        {
          id: "case1",
          category: "Spam",
          target: "communityPost:post",
          status: "reviewing",
          communityOnly: true,
          assignedToMe: true,
          version: 1,
          createdAt: new Date().toISOString(),
        },
      ],
    }),
    () => {},
    () => {}
  );
  await flow.history("queue");
  expect(
    flow.screen().navigation?.some((c) => c.label === "Administration")
  ).toBe(false);
  expect(flow.screen().queues?.some((c) => c.label === "Global posts")).toBe(
    false
  );
  flow
    .screen()
    .controls.find((c) => c.row)
    ?.press();
  const labels = flow.screen().controls.map((c) => c.label);
  expect(labels).toContain("Remove");
  expect(labels).toContain("Escalate");
  expect(labels).not.toContain("Assign moderator");
  expect(labels).not.toContain("Warn");
});

test("settings opens blocked accounts directly and searches the chosen network", async () => {
  const requests: string[] = [];
  const flow = new SafetyWorkflow(
    (path) => {
      requests.push(path);
      return { blockedUsers: [], cursor: null };
    },
    () => {},
    () => {}
  );
  await flow.openBlocks();
  expect(flow.screen().title).toBe("Blocked accounts");
  expect(requests).toEqual(["/api/messages/blocks?network=asm&q=&cursor="]);
  await flow
    .screen()
    .controls.find((item) => item.label === "View Bluesky blocks")
    ?.press();
  flow.setNote("example.test");
  await flow.screen().search?.();
  expect(requests.at(-1)).toBe(
    "/api/messages/blocks?network=bluesky&q=example.test&cursor="
  );
});

test("dialog snapshots distinguish loading, empty views and an external report", async () => {
  const frames: ReturnType<SafetyWorkflow["snapshot"]>[] = [];
  const flow: SafetyWorkflow = new SafetyWorkflow(
    () => ({ rows: [], blockedUsers: [] }),
    () => frames.push(flow.snapshot()),
    () => {}
  );
  expect(flow.snapshot().screen.empty).toBeUndefined();
  await flow.history();
  expect(frames[0]?.busy).toBe(true);
  expect(frames[0]?.screen.empty).toBeUndefined();
  const reports = frames.at(-1);
  expect(reports?.screen.empty?.title).toBe("No reports yet");
  await flow.history("account");
  expect(frames.at(-1)?.screen.empty?.title).toBe("No account actions");
  await flow.openBlocks();
  expect(frames.at(-1)?.screen.empty?.title).toBe("No blocked ASM accounts");
  flow.start({
    kind: "external",
    id: "at://did:plc:sample/app.bsky.feed.post/123",
    authorId: "did:plc:sample",
    label: "Bluesky post",
  });
  expect(frames.at(-1)?.screen.step).toBe(1);
  expect(frames.at(-1)?.screen.empty).toBeUndefined();
  expect(reports?.screen.empty?.title).toBe("No reports yet");
});

test("profile ban reads a fresh account version and requires an explicit reason and confirmation", async () => {
  const writes: unknown[] = [];
  const flow = new SafetyWorkflow(
    (path, body) => {
      if (body) {
        writes.push(body);
        return { ok: true };
      }
      expect(path).toBe("/api/safety?view=management&subject=river-id");
      return {
        accounts: [
          {
            id: "river-id",
            username: "river",
            displayName: "River",
            role: "user",
            banned: false,
            safetyVersion: 8,
          },
        ],
      };
    },
    () => {},
    () => {}
  );
  flow.start({
    id: "river-id",
    kind: "account",
    label: "@river",
    platformBan: true,
  });
  await Bun.sleep(0);
  expect(flow.screen().title).toBe("Ban from platform?");
  expect(flow.screen().controls.some((c) => c.label === "Confirm change")).toBe(
    false
  );
  expect(writes).toHaveLength(0);
  flow.setNote("Repeated spam");
  await flow
    .screen()
    .controls.find((c) => c.label === "Confirm change")
    ?.press();
  expect(writes).toEqual([
    { id: "river-id", reason: "Repeated spam", version: 8, manage: "suspend" },
  ]);
  expect(flow.screen().title).toBe("Account banned");
});

test("a notification opens the authorized case directly even outside the first page", async () => {
  const requests: string[] = [];
  const workflow = new SafetyWorkflow(
    (path) => {
      requests.push(path);
      return {
        rows: path.includes("view=account")
          ? [
              {
                id: "case1",
                version: 1,
                category: "Spam",
                target: "post:fixture",
                status: "hidden",
                createdAt: "2026-01-01T00:00:00Z",
              },
            ]
          : [],
      };
    },
    () => {},
    () => {}
  );
  await workflow.openCase("case1");
  expect(workflow.screen().summary?.target).toBe("post:fixture");
  expect(requests).toEqual([
    "/api/safety?view=reports&caseId=case1",
    "/api/safety?view=account&caseId=case1",
  ]);
});
