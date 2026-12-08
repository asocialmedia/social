import { expect, test } from "bun:test";

import {
  DEN_MESSAGE_SEND_HOUR_RATE_LIMIT,
  DEN_MESSAGE_SEND_RATE_LIMIT,
} from "@/lib/messages/den-rate-limit";

test("the burst budget sits above every published human-facing figure", () => {
  // Slack publishes 1 message per second per channel and tolerates short
  // bursts; Telegram publishes ~1 per second in a chat; Discord's gateway
  // allowlist is 120 events per 60s for everything, so three a second for one
  // event type would already exceed it. Two a second is above all three, which
  // is the point: a limiter tighter than what the platforms permit throttles
  // honest users to protect the database from a script.
  const perSecond =
    DEN_MESSAGE_SEND_RATE_LIMIT.limit /
    DEN_MESSAGE_SEND_RATE_LIMIT.windowSeconds;
  expect(perSecond).toBeGreaterThan(1);
  expect(perSecond).toBeLessThanOrEqual(3);
});

test("both send budgets slide, so there is no window boundary to aim at", () => {
  // A fixed window would let a caller spend twenty sends at 9.9s and twenty
  // more at 10.1s: 40 in 200ms against a stated budget of 20.
  expect(DEN_MESSAGE_SEND_RATE_LIMIT.window).toBe("sliding");
  expect(DEN_MESSAGE_SEND_HOUR_RATE_LIMIT.window).toBe("sliding");
});

test("the sustained budget is ten a minute, not ten an hour", () => {
  // Pinned because the number is the difference between bounding a script and
  // bounding a person: 600 an hour is a script, 60 an hour would start
  // refusing somebody pasting a long conversation into a DM.
  expect(DEN_MESSAGE_SEND_HOUR_RATE_LIMIT.windowSeconds).toBe(3600);
  expect(DEN_MESSAGE_SEND_HOUR_RATE_LIMIT.limit).toBe(600);
});
