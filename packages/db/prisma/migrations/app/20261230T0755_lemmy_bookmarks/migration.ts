#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/5be5e0b7fd26da7eebbb095af4becdbd0b1568939090b4354652f59e657bd007/contract";
import endContract from "../../snapshots/5be5e0b7fd26da7eebbb095af4becdbd0b1568939090b4354652f59e657bd007/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/2654e297f54112076fe13fc3557629de2b445fe03dfb83541d4ce318e85fae78/contract";
import startContract from "../../snapshots/2654e297f54112076fe13fc3557629de2b445fe03dfb83541d4ce318e85fae78/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "lemmy_bookmarks",
        columns: [
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("id", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("postId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("postRef", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("userId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
        ],
        constraints: [primaryKey(["id"])],
      }),
      this.addUnique({
        schema: "public",
        table: "lemmy_bookmarks",
        constraint: "lemmy_bookmarks_userId_postId_key",
        columns: ["userId", "postId"],
      }),
      this.createIndex({
        schema: "public",
        table: "lemmy_bookmarks",
        index: "lemmy_bookmarks_userId_createdAt_id_idx_786b3fe4",
        columns: ["userId", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "lemmy_bookmarks",
        index: "lemmy_bookmarks_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "lemmy_bookmarks",
        foreignKey: {
          name: "lemmy_bookmarks_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
          onUpdate: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
