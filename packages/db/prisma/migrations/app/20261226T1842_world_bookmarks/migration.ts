#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/38bf253096d2556682f00c25b919c4ac8d6670c8cc62004ded4a12899efb9816/contract";
import endContract from "../../snapshots/38bf253096d2556682f00c25b919c4ac8d6670c8cc62004ded4a12899efb9816/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract";
import startContract from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "world_bookmarks",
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
          col("snapshot", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("storyKey", "text", {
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
        table: "world_bookmarks",
        constraint: "world_bookmarks_userId_storyKey_key",
        columns: ["userId", "storyKey"],
      }),
      this.createIndex({
        schema: "public",
        table: "world_bookmarks",
        index: "world_bookmarks_userId_createdAt_idx_f726f04a",
        columns: ["userId", "createdAt"],
      }),
      this.createIndex({
        schema: "public",
        table: "world_bookmarks",
        index: "world_bookmarks_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "world_bookmarks",
        foreignKey: {
          name: "world_bookmarks_userId_fkey",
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
