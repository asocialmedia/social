#!/usr/bin/env -S node
import { Migration, MigrationCLI } from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/06e29a1f3169a43490ece015adfea607acf663cfa8bb9d2112186f094e3d7be6/contract";
import startContract from "../../snapshots/06e29a1f3169a43490ece015adfea607acf663cfa8bb9d2112186f094e3d7be6/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/7a64d98f35c3167636b2be87fbf2b7265dadc1c92c9cc7cb96ba6e9be82f28bf/contract";
import endContract from "../../snapshots/7a64d98f35c3167636b2be87fbf2b7265dadc1c92c9cc7cb96ba6e9be82f28bf/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropNotNull({
        schema: "public",
        table: "message_incognito_sessions",
        column: "expiresAt",
      }),
      this.createIndex({
        schema: "public",
        table: "message_incognito_messages",
        index: "incognito_message_expiry_due_3855cff1",
        columns: ["createdAt", "id"],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
