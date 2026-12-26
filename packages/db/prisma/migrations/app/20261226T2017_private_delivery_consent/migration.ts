#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/014d3de16ea52455208fbfcfd823b46b73f2fd9c87dc6f01a11569845909145e/contract";
import endContract from "../../snapshots/014d3de16ea52455208fbfcfd823b46b73f2fd9c87dc6f01a11569845909145e/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract";
import startContract from "../../snapshots/547f94749ba8e444aca215d4daa6ff012b062ecba826ae5662cda05f7a0902d8/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: "public",
        table: "message_conversation_members",
        column: col("privateDeliveryVote", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "message_conversation_members",
        column: col("privateDeliveryVoteUntil", "timestamp(3)", {
          codecRef: {
            codecId: "pg/timestamp-temporal@1",
            typeParams: { precision: 3 },
          },
        }),
      }),
      this.addColumn({
        schema: "public",
        table: "message_conversations",
        column: col("privateDeliveryVersion", "int4", {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: "pg/int4@1" },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
