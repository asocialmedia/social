#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/8df3e84f6363394a71df980c35d18a6da17ab317dd151dabda6ea5ca47c0130a/contract";
import endContract from "../../snapshots/8df3e84f6363394a71df980c35d18a6da17ab317dd151dabda6ea5ca47c0130a/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/80a1709124aa2a1eb5086864cfcc3bd9d45cdeec7dff11f37dfeb17b2ee2422b/contract";
import startContract from "../../snapshots/80a1709124aa2a1eb5086864cfcc3bd9d45cdeec7dff11f37dfeb17b2ee2422b/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "post_media",
        column: col("stickerOperationId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addUnique({
        schema: "public",
        table: "post_media",
        constraint: "post_media_userId_stickerOperationId_key",
        columns: ["userId", "stickerOperationId"],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
