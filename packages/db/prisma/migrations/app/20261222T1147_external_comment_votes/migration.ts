#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  primaryKey,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/18d0e6204e204647f57087f6171dc1c1797a9cd1f5c5ce8e9553b6923f1f99c2/contract";
import startContract from "../../snapshots/18d0e6204e204647f57087f6171dc1c1797a9cd1f5c5ce8e9553b6923f1f99c2/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract";
import endContract from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "external_comment_votes",
        columns: [
          col("commentId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("value", "int4", {
            notNull: true,
            codecRef: { codecId: "pg/int4@1" },
          }),
        ],
        constraints: [primaryKey(["commentId", "userId"])],
      }),
      this.createIndex({
        schema: "public",
        table: "external_comment_votes",
        index: "external_comment_votes_commentId_idx_b5a4f615",
        columns: ["commentId"],
      }),
      this.createIndex({
        schema: "public",
        table: "external_comment_votes",
        index: "external_comment_votes_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "external_comment_votes",
        foreignKey: {
          name: "external_comment_votes_commentId_fkey",
          columns: ["commentId"],
          references: {
            schema: "public",
            table: "external_comments",
            columns: ["id"],
          },
          onDelete: "cascade",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "external_comment_votes",
        foreignKey: {
          name: "external_comment_votes_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
