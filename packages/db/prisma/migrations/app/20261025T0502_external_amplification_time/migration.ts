#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";
import postgres from "@prisma/orm-postgres/runtime";

import type { Contract as End } from "../../snapshots/4155fed29538ea060174c02b1642761ba2009e672faf9233703db5c4f6fccf54/contract";
import endContract from "../../snapshots/4155fed29538ea060174c02b1642761ba2009e672faf9233703db5c4f6fccf54/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/cd304a88e9a9a0fdb00a1711e53141df4cecca893399f1692927cdad6dc8134e/contract";
import startContract from "../../snapshots/cd304a88e9a9a0fdb00a1711e53141df4cecca893399f1692927cdad6dc8134e/contract.json" with { type: "json" };
const { sql: db, contract } = postgres<End>({ contractJson: endContract });

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "external_engagements",
        column: col("amplifiedAt", "timestamp(3)", {
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      // Historical amplification times were not stored; the first engagement is a stable estimate.
      this.dataTransform(
        contract,
        "backfill-external_engagements-amplifiedAt",
        {
          check: () =>
            db.public.external_engagements
              .select("userId")
              .where((fields, fns) => fns.eq(fields.amplifiedAt, null))
              .limit(1),
          run: () =>
            db.public.external_engagements
              .update((fields) => ({ amplifiedAt: fields.createdAt }))
              .where((fields, fns) => fns.eq(fields.amplifiedAt, null)),
        }
      ),
      this.setNotNull({
        schema: "public",
        table: "external_engagements",
        column: "amplifiedAt",
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
