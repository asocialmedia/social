#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/2fbe09610584af00d5996abfba2276d10ecd8aa5d11ea77691c34a569fe1b7fd/contract";
import startContract from "../../snapshots/2fbe09610584af00d5996abfba2276d10ecd8aa5d11ea77691c34a569fe1b7fd/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/3cdeb0caf77e8231dc35c61af27c6272cbe76b62d6c59bb9c3fe320ceffacece/contract";
import endContract from "../../snapshots/3cdeb0caf77e8231dc35c61af27c6272cbe76b62d6c59bb9c3fe320ceffacece/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropIndex({
        schema: "public",
        table: "password_reset_tokens",
        index: "password_reset_tokens_token_idx",
      }),
      this.addColumn({
        schema: "public",
        table: "external_engagements",
        column: col("amplifiedAt", "timestamp(3)", {
          notNull: true,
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
