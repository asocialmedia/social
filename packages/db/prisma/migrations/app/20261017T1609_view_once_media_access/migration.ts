#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/9bc552ea89b941358132a7f8b4b7df380bfdcf2e6433bafb5842115babf5bfe0/contract";
import startContract from "../../snapshots/9bc552ea89b941358132a7f8b4b7df380bfdcf2e6433bafb5842115babf5bfe0/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/67ca88e6d596abcdaf6ead54179bf1a6cfc6bb524b9ef28238f2626ec39b0a6b/contract";
import endContract from "../../snapshots/67ca88e6d596abcdaf6ead54179bf1a6cfc6bb524b9ef28238f2626ec39b0a6b/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "post_media",
        column: col("messageViewOnce", "bool", {
          notNull: true,
          default: lit(false),
          codecRef: { codecId: "pg/bool@1" },
        }),
      }),
      this.createIndex({
        schema: "public",
        table: "message_media_links",
        index: "message_media_viewonce_media_unique_ff0d1126",
        columns: ["mediaId"],
        extras: { where: '("viewOnce")', unique: true },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
