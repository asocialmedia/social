#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/3e057e597e62d6b0260bc10e5f906f9ffdb40787e231b6539d87057554a02536/contract";
import endContract from "../../snapshots/3e057e597e62d6b0260bc10e5f906f9ffdb40787e231b6539d87057554a02536/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/ee2d1c21d92b7b85ace3b2b408328ed5bceb9a536077da8f95bf526cb51e6581/contract";
import startContract from "../../snapshots/ee2d1c21d92b7b85ace3b2b408328ed5bceb9a536077da8f95bf526cb51e6581/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "external_blocks",
        columns: [
          col("authorDid", "text", {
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
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["userId", "authorDid"])],
      }),
      this.createIndex({
        schema: "public",
        table: "external_blocks",
        index: "external_blocks_userId_createdAt_authorDid_idx_46ebc60d",
        columns: ["userId", "createdAt", "authorDid"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "external_blocks",
        foreignKey: {
          name: "external_blocks_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
