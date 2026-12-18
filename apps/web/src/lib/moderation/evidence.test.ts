import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { sealEvidence, readEvidence } from "./evidence";

test("sealed evidence is case-bound and expires independently of cleanup", () => {
  const prior = process.env.SAFETY_EVIDENCE_KEY;
  try {
    process.env.SAFETY_EVIDENCE_KEY = randomBytes(32).toString("hex");
    const sealed = sealEvidence("case", "sample evidence");
    expect(sealed).not.toContain("sample evidence");
    expect(readEvidence("case", sealed, new Date())).toBe("sample evidence");
    expect(readEvidence("other", sealed, new Date())).toBeNull();
    expect(readEvidence("case", sealed, new Date(0))).toBeNull();
    delete process.env.SAFETY_EVIDENCE_KEY;
    expect(readEvidence("case", sealed, new Date())).toBeNull();
  } finally {
    if (prior === undefined) {
      delete process.env.SAFETY_EVIDENCE_KEY;
    } else {
      process.env.SAFETY_EVIDENCE_KEY = prior;
    }
  }
});
