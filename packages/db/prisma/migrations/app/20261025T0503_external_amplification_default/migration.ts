#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc/contract";
import endContract from "../../snapshots/303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/4155fed29538ea060174c02b1642761ba2009e672faf9233703db5c4f6fccf54/contract";
import startContract from "../../snapshots/4155fed29538ea060174c02b1642761ba2009e672faf9233703db5c4f6fccf54/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.setDefault({
        schema: "public",
        table: "external_engagements",
        column: col("amplifiedAt", "timestamp(3)", {
          default: fn("now()"),
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.createIndex({
        schema: "public",
        table: "external_engagements",
        index: "external_engagement_amplification_time_idx",
        columns: ["userId", "amplified", "amplifiedAt", "externalPostId"],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
