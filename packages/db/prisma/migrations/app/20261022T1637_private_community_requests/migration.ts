#!/usr/bin/env -S node
import { Migration, MigrationCLI, col } from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/14177e8e346b07437f244d3a282e0331765976ea7982051dffe351a9b5cb2b1e/contract";
import startContract from "../../snapshots/14177e8e346b07437f244d3a282e0331765976ea7982051dffe351a9b5cb2b1e/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/fb5aa7e8e8e2ff0ff2571f272f47928670f181ae0e681d1f5d15a866c580c5f1/contract";
import endContract from "../../snapshots/fb5aa7e8e8e2ff0ff2571f272f47928670f181ae0e681d1f5d15a866c580c5f1/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addNativeEnumValue({
        schema: "public",
        typeName: "NotificationType",
        value: "COMMUNITY_JOIN_REQUEST",
      }),
      this.addNativeEnumValue({
        schema: "public",
        typeName: "NotificationType",
        value: "COMMUNITY_JOIN_APPROVED",
      }),
      this.addNativeEnumValue({
        schema: "public",
        typeName: "NotificationType",
        value: "COMMUNITY_JOIN_DECLINED",
      }),
      this.addColumn({
        schema: "public",
        table: "notifications",
        column: col("membershipRequestId", "text", {
          codecRef: { codecId: "pg/text@1" },
        }),
      }),
      this.createIndex({
        schema: "public",
        table: "community_members",
        index: "community_members_request_page_idx",
        columns: ["communityId", "status", "createdAt", "id"],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
