#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/3cdeb0caf77e8231dc35c61af27c6272cbe76b62d6c59bb9c3fe320ceffacece/contract";
import startContract from "../../snapshots/3cdeb0caf77e8231dc35c61af27c6272cbe76b62d6c59bb9c3fe320ceffacece/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/c7b904b3c9b618a5c2f36ed6e07fee36b63f4edb831fa1e22a187bdb5d9d0226/contract";
import endContract from "../../snapshots/c7b904b3c9b618a5c2f36ed6e07fee36b63f4edb831fa1e22a187bdb5d9d0226/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "users",
        column: col("customUrls", "text[]", {
          codecRef: { codecId: "pg/text@1", many: true },
        }),
      }),
      this.addCheckConstraint({
        schema: "public",
        table: "users",
        constraint: "users_customUrls_elem_not_null_e651ac78",
        expression: 'array_position("customUrls", NULL) IS NULL',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
