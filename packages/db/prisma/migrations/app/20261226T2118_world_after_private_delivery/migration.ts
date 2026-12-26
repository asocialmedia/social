#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract";
import endContract from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/014d3de16ea52455208fbfcfd823b46b73f2fd9c87dc6f01a11569845909145e/contract";
import startContract from "../../snapshots/014d3de16ea52455208fbfcfd823b46b73f2fd9c87dc6f01a11569845909145e/contract.json" with { type: "json" };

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
      this.createTable({
        schema: "public",
        table: "world_eddies",
        columns: [
          col("content", "text", {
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
          col("id", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("requestId", "text", {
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
      this.createTable({
        schema: "public",
        table: "world_votes",
        columns: [
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("storyKey", "text", {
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
        constraints: [primaryKey(["userId", "storyKey"])],
      }),
      this.addUnique({
        schema: "public",
        table: "world_bookmarks",
        constraint: "world_bookmarks_userId_storyKey_key",
        columns: ["userId", "storyKey"],
      }),
      this.addUnique({
        schema: "public",
        table: "world_eddies",
        constraint: "world_eddies_userId_requestId_key",
        columns: ["userId", "requestId"],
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
      this.createIndex({
        schema: "public",
        table: "world_eddies",
        index: "world_eddies_storyKey_createdAt_id_idx_864d54cc",
        columns: ["storyKey", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "world_eddies",
        index: "world_eddies_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.createIndex({
        schema: "public",
        table: "world_votes",
        index: "world_votes_storyKey_value_idx_27cd4543",
        columns: ["storyKey", "value"],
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
      this.addForeignKey({
        schema: "public",
        table: "world_eddies",
        foreignKey: {
          name: "world_eddies_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "world_votes",
        foreignKey: {
          name: "world_votes_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
