#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/2654e297f54112076fe13fc3557629de2b445fe03dfb83541d4ce318e85fae78/contract";
import endContract from "../../snapshots/2654e297f54112076fe13fc3557629de2b445fe03dfb83541d4ce318e85fae78/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/f2b7370d5f7c53deade1c2421a1df98264105c5e9074ddd78e0455907d5bd4a9/contract";
import startContract from "../../snapshots/f2b7370d5f7c53deade1c2421a1df98264105c5e9074ddd78e0455907d5bd4a9/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "community_invitations",
        columns: [
          col("communityId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("expiresAt", "timestamp(3)", {
            notNull: true,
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
        constraints: [primaryKey(["communityId", "userId"])],
      }),
      this.addColumn({
        schema: "public",
        table: "communities",
        column: col("inviteOnly", "bool", {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: "pg/bool@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "communities",
        column: col("rules", "text[]", {
          codecRef: { codecId: "pg/text@1", many: true },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("editCount", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("editedAt", "timestamp(3)", {
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "posts",
        column: col("replyPolicy", "text", {
          notNull: true,
          default: lit("everyone"),
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addCheckConstraint({
        schema: "public",
        table: "communities",
        constraint: "communities_rules_elem_not_null_98eb49f4",
        expression: sql`array_position("rules", NULL) IS NULL`,
      }),
      this.createIndex({
        schema: "public",
        table: "community_invitations",
        index: "community_invitations_userId_idx_a489d58a",
        columns: ["userId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "community_invitations",
        foreignKey: {
          name: "community_invitations_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "cascade",
          onUpdate: "cascade",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "community_invitations",
        foreignKey: {
          name: "community_invitations_communityId_fkey",
          columns: ["communityId"],
          references: {
            schema: "public",
            table: "communities",
            columns: ["id"],
          },
          onDelete: "cascade",
          onUpdate: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
