#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/9d96222ffeda804be9679e38f98784fee138cabb5976c855d6cd37df6588be32/contract";
import startContract from "../../snapshots/9d96222ffeda804be9679e38f98784fee138cabb5976c855d6cd37df6588be32/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/8670d91395eeaf594f5f0df8519e5e05ceea1ced5a689e323a64051ae0965e02/contract";
import endContract from "../../snapshots/8670d91395eeaf594f5f0df8519e5e05ceea1ced5a689e323a64051ae0965e02/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: "public",
        table: "aura_logs",
        constraint: "aura_logs_reversesAuraLogId_key",
      }),
      this.createTable({
        schema: "public",
        table: "view_aura_reversals",
        columns: [
          col("awardId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("moderatorId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("reversalId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["awardId"])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
