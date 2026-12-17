#!/usr/bin/env -S node
import { Migration, MigrationCLI } from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/09c7e7b2961fd9e1bd5d18867503f8c126daf0d97c68d879e680c297a5b6d424/contract";
import endContract from "../../snapshots/09c7e7b2961fd9e1bd5d18867503f8c126daf0d97c68d879e680c297a5b6d424/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract";
import startContract from "../../snapshots/113ea09eb678674dcc1d97713e2463b229786a556dbfec0d51c3be85af6e3c3a/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  // Existing rows were covered by the previous FKs. Validate after commit in prisma-sync.
  private async deferredForeignKey(options: Parameters<M["addForeignKey"]>[0]) {
    const operation = await this.addForeignKey(options);
    return {
      ...operation,
      execute: operation.execute.map((step) => ({
        ...step,
        sql: step.sql + " NOT VALID",
      })),
    };
  }

  override get operations() {
    return [
      this.dropConstraint({
        schema: "public",
        table: "comments",
        constraint: "comments_userId_fkey",
        kind: "foreignKey",
      }),
      this.dropConstraint({
        schema: "public",
        table: "external_comments",
        constraint: "external_comments_userId_fkey",
        kind: "foreignKey",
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
      this.deferredForeignKey({
        schema: "public",
        table: "comments",
        foreignKey: {
          name: "comments_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "restrict",
          onUpdate: "cascade",
        },
      }),
      this.deferredForeignKey({
        schema: "public",
        table: "external_comments",
        foreignKey: {
          name: "external_comments_userId_fkey",
          columns: ["userId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "restrict",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
