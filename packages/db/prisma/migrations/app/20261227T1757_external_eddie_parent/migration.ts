#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract";
import startContract from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/f2b7370d5f7c53deade1c2421a1df98264105c5e9074ddd78e0455907d5bd4a9/contract";
import endContract from "../../snapshots/f2b7370d5f7c53deade1c2421a1df98264105c5e9074ddd78e0455907d5bd4a9/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "external_comments",
        column: col("parentId", "text", { codecRef: { codecId: "pg/text@1" } }),
      }),
      this.addForeignKey({
        schema: "public",
        table: "external_comments",
        foreignKey: {
          name: "external_comments_parentId_fkey",
          columns: ["parentId"],
          references: {
            schema: "public",
            table: "external_comments",
            columns: ["id"],
          },
          onDelete: "setNull",
          onUpdate: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
