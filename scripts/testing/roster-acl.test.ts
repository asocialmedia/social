import { expect, test } from "bun:test";

import { createRosterAcl } from "./roster-acl";

test("roster ACL grants separate disposable tokens with only the intended commands", () => {
  const { readerToken, operatorToken, content } = createRosterAcl();
  expect(readerToken).not.toBe(operatorToken);
  expect(readerToken).not.toBe(createRosterAcl().readerToken);
  for (const token of [readerToken, operatorToken]) {
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(content).not.toContain(token);
  }
  const key = "~asm:{feed-authority}:worker-ids:v2";
  expect(content.split("\n")).toEqual([
    "user default off",
    `user asm_roster_reader on #${Bun.SHA256.hash(readerToken, "hex")} ${key} +get`,
    `user asm_roster_operator on #${Bun.SHA256.hash(operatorToken, "hex")} ${key} +get +set +del`,
    "",
  ]);
});
