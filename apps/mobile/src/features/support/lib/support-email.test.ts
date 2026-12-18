import { test, expect } from "bun:test";

import { supportEmailDraft } from "./support-form";

test("support email preserves the message without adding recipients from user input", () => {
  const url = new URL(
    supportEmailDraft({
      browser: "app",
      os: "android",
      email: "user@example.com",
      category: "help",
      priority: "medium",
      type: "issue",
      subject: "Reply\n&bcc=other",
      message: "one + two & three",
    })
  );
  expect(url.pathname).toBe("hello@asocialmedia.cc");
  expect(url.searchParams.get("subject")).toBe("Reply &bcc=other");
  expect(url.searchParams.has("bcc")).toBe(false);
  expect(url.searchParams.get("body")).toContain("one + two & three");
});
