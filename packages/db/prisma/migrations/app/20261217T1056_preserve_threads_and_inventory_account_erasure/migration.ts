#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract";
import startContract from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/777bfef8c694e15ab4889f33427db55e272d9f858187b0082e4578fb42873d25/contract";
import endContract from "../../snapshots/777bfef8c694e15ab4889f33427db55e272d9f858187b0082e4578fb42873d25/contract.json" with { type: "json" };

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
      this.dropNotNull({
        schema: "public",
        table: "comments",
        column: "userId",
      }),
      this.dropNotNull({
        schema: "public",
        table: "external_comments",
        column: "userId",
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
