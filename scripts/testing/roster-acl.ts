import { createHash, randomBytes } from "node:crypto";

// Mirror the production key and role permissions in apps/protocols/README.md.
const WORKER_ROSTER_KEY = "asm:{feed-authority}:worker-ids:v2";

function createRosterCredential() {
  // Match ACL GENPASS's 256 bits of entropy and Redis's #<sha256> ACL format.
  const token = randomBytes(32).toString("hex");
  const digest = createHash("sha256").update(token).digest("hex");
  return { token, digest };
}

export function createRosterAcl() {
  const reader = createRosterCredential();
  const operator = createRosterCredential();
  return {
    readerToken: reader.token,
    operatorToken: operator.token,
    content: [
      "user default off",
      `user asm_roster_reader on #${reader.digest} ~${WORKER_ROSTER_KEY} +get`,
      `user asm_roster_operator on #${operator.digest} ~${WORKER_ROSTER_KEY} +get +set +del`,
      "",
    ].join("\n"),
  };
}
