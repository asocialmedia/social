#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/18d0e6204e204647f57087f6171dc1c1797a9cd1f5c5ce8e9553b6923f1f99c2/contract";
import endContract from "../../snapshots/18d0e6204e204647f57087f6171dc1c1797a9cd1f5c5ce8e9553b6923f1f99c2/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/583034ca0448df0cc60ae537b021c4aaaf027c892923f85a042b1bb151aa8c70/contract";
import startContract from "../../snapshots/583034ca0448df0cc60ae537b021c4aaaf027c892923f85a042b1bb151aa8c70/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "notifications",
        column: col("channelId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "notifications",
        column: col("chatMessageId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "notifications",
        column: col("safetyCaseId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "notifications",
        column: col("threadId", "text", { codecRef: { codecId: "pg/text@1" } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
