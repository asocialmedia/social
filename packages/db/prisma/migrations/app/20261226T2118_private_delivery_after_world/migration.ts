#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  lit,
} from "@prisma/orm-postgres/migration";

import type { Contract as End } from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract";
import endContract from "../../snapshots/01b229af1324f157d06e22c5c0bbe7666c14f90e8b29bbd7e1dd20295b590b2e/contract.json" with { type: "json" };
import type { Contract as Start } from "../../snapshots/eafe177bb6dc5f9f0e9cf68245c9fd877d1c9be61e39e961de9f40abddb2ac9f/contract";
import startContract from "../../snapshots/eafe177bb6dc5f9f0e9cf68245c9fd877d1c9be61e39e961de9f40abddb2ac9f/contract.json" with { type: "json" };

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
