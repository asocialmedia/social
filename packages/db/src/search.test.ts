import { expect, test } from "bun:test";
import path from "node:path";

test("declares trigram indexes for every substring search column", async () => {
  const contract = await Bun.file(
    path.join(import.meta.dirname, "../prisma/contract.prisma")
  ).text();
  const indexedColumns = [
    "username gin_trgm_ops",
    '"displayName" gin_trgm_ops',
    '"displayUsername" gin_trgm_ops',
    "content gin_trgm_ops",
    "description gin_trgm_ops",
    "name gin_trgm_ops",
    "slug gin_trgm_ops",
  ];

  for (const expression of indexedColumns) {
    expect(contract).toContain(`@@index(expression: sql\`${expression}\``);
  }
});
