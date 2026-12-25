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

import type { Contract as Start } from "../../snapshots/3e057e597e62d6b0260bc10e5f906f9ffdb40787e231b6539d87057554a02536/contract";
import startContract from "../../snapshots/3e057e597e62d6b0260bc10e5f906f9ffdb40787e231b6539d87057554a02536/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/583034ca0448df0cc60ae537b021c4aaaf027c892923f85a042b1bb151aa8c70/contract";
import endContract from "../../snapshots/583034ca0448df0cc60ae537b021c4aaaf027c892923f85a042b1bb151aa8c70/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "safety_admin_events",
        columns: [
          col("action", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("actorId", "text", { codecRef: { codecId: "pg/text@1" } }),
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
          col("previous", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("reason", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("userId", "text", { codecRef: { codecId: "pg/text@1" } }),
        ],
        constraints: [primaryKey(["id"])],
      }),
      this.addColumn({
        schema: "public",
        table: "safety_cases",
        column: col("communityId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "users",
        column: col("safetyVersion", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.createIndex({
        schema: "public",
        table: "safety_admin_events",
        index: "safety_admin_events_actorId_idx_a58f6b4b",
        columns: ["actorId"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_admin_events",
        index: "safety_admin_events_userId_createdAt_id_idx_786b3fe4",
        columns: ["userId", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_cases",
        index: "safety_cases_communityId_status_createdAt_id_idx_f02ec157",
        columns: ["communityId", "status", "createdAt", "id"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_admin_events",
        foreignKey: {
          name: "safety_admin_events_actorId_fkey",
          columns: ["actorId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "setNull",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_admin_events",
        foreignKey: {
          name: "safety_admin_events_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "setNull",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_cases",
        foreignKey: {
          name: "safety_cases_communityId_fkey",
          columns: ["communityId"],
          references: {
            schema: "public",
            table: "communities",
            columns: ["id"],
          },
          onDelete: "setNull",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
