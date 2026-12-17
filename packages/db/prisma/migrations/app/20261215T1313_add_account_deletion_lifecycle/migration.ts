#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  primaryKey,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract";
import endContract from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/8670d91395eeaf594f5f0df8519e5e05ceea1ced5a689e323a64051ae0965e02/contract";
import startContract from "../../snapshots/8670d91395eeaf594f5f0df8519e5e05ceea1ced5a689e323a64051ae0965e02/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "account_deletion_requests",
        columns: [
          col("acceptedAt", "timestamp(3)", {
            notNull: true,
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("purgeAt", "timestamp(3)", {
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
        constraints: [primaryKey(["userId"])],
      }),
      this.createTable({
        schema: "public",
        table: "account_deletion_reservations",
        columns: [
          col("digest", "text", {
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
        ],
        constraints: [primaryKey(["digest"])],
      }),
      this.addColumn({
        schema: "public",
        table: "users",
        column: col("accountDeletionAcceptedAt", "timestamp(3)", {
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.createIndex({
        schema: "public",
        table: "account_deletion_requests",
        index: "account_deletion_requests_purgeAt_userId_idx_80d77c06",
        columns: ["purgeAt", "userId"],
      }),
      this.createIndex({
        schema: "public",
        table: "account_deletion_reservations",
        index: "account_deletion_reservations_expiresAt_idx_6b6b8c10",
        columns: ["expiresAt"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "account_deletion_requests",
        foreignKey: {
          name: "account_deletion_requests_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "restrict",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
