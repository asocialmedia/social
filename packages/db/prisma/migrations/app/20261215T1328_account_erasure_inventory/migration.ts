#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/09c7e7b2961fd9e1bd5d18867503f8c126daf0d97c68d879e680c297a5b6d424/contract";
import startContract from "../../snapshots/09c7e7b2961fd9e1bd5d18867503f8c126daf0d97c68d879e680c297a5b6d424/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/6f1f1599ff9b7cf9cf787d3d740d4d71f4b250e78575e79c1d673e9d00c3b0de/contract";
import endContract from "../../snapshots/6f1f1599ff9b7cf9cf787d3d740d4d71f4b250e78575e79c1d673e9d00c3b0de/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "account_deletion_objects",
        columns: [
          col("key", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("mediaId", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["userId", "key"])],
      }),
      this.addColumn({
        schema: "public",
        table: "account_deletion_requests",
        column: col("nextAttemptAt", "timestamp(3)", {
          notNull: true,
          default: fn(sql`now()`),
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "account_deletion_requests",
        column: col("receiptDigest", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "message_conversations",
        column: col("deletedPeerUntil", "timestamp(3)", {
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.addUnique({
        schema: "public",
        table: "account_deletion_requests",
        constraint: "account_deletion_requests_receiptDigest_key",
        columns: ["receiptDigest"],
      }),
      this.createIndex({
        schema: "public",
        table: "account_deletion_objects",
        index: "account_deletion_objects_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.createIndex({
        schema: "public",
        table: "account_deletion_requests",
        index: "account_deletion_requests_nextAttemptAt_userId_idx_d89c5b83",
        columns: ["nextAttemptAt", "userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "account_deletion_objects",
        foreignKey: {
          name: "account_deletion_objects_userId_fkey",
          columns: ["userId"],
          references: {
            schema: "public",
            table: "account_deletion_requests",
            columns: ["userId"],
          },
          onDelete: "restrict",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
