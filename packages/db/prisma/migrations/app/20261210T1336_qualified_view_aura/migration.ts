#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/9d96222ffeda804be9679e38f98784fee138cabb5976c855d6cd37df6588be32/contract";
import endContract from "../../snapshots/9d96222ffeda804be9679e38f98784fee138cabb5976c855d6cd37df6588be32/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/c7b904b3c9b618a5c2f36ed6e07fee36b63f4edb831fa1e22a187bdb5d9d0226/contract";
import startContract from "../../snapshots/c7b904b3c9b618a5c2f36ed6e07fee36b63f4edb831fa1e22a187bdb5d9d0226/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "post_view_readers",
        columns: [
          col("eligibleAt", "timestamp(3)", {
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("firstViewedAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("lastViewedAt", "timestamp(3)", {
            notNull: true,
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("postId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["postId", "userId"])],
      }),
      this.createTable({
        schema: "public",
        table: "view_abuse_confirmations",
        columns: [
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("evidence", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("moderatorId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("postId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["userId", "moderatorId", "postId"])],
      }),
      this.addColumn({
        schema: "public",
        table: "aura_logs",
        column: col("eligibleViews", "int4", {
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "aura_logs",
        column: col("moderationReason", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "aura_logs",
        column: col("reversesAuraLogId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("eligibleViewCount", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("rankedViewCount", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("reviewedEligibleViewCount", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("viewAuraHoldReason", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addUnique({
        schema: "public",
        table: "aura_logs",
        constraint: "aura_logs_reversesAuraLogId_key",
        columns: ["reversesAuraLogId"],
      }),
      this.createIndex({
        schema: "public",
        table: "post_view_readers",
        index: "post_view_readers_postId_firstViewedAt_idx_4e81ee2c",
        columns: ["postId", "firstViewedAt"],
      }),
      this.createIndex({
        schema: "public",
        table: "post_view_readers",
        index: "post_view_readers_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "post_view_readers",
        foreignKey: {
          name: "post_view_readers_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "post_view_readers",
        foreignKey: {
          name: "post_view_readers_postId_fkey",
          columns: ["postId"],
          references: { schema: "public", table: "posts", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
