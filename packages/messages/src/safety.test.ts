import { describe, expect, test } from "bun:test";

import { SafetyWorkflow, validReason } from "./safety";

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
