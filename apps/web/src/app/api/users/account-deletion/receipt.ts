import { createHash } from "node:crypto";

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function receiptCode(proof: string) {
  return digest(`account-deletion-status-v1:${proof}`);
}

export function privateResponse(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
