#!/usr/bin/env -S node
import { Migration, MigrationCLI } from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc/contract";
import startContract from "../../snapshots/303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/ed2a784ea2890080af752f4b760b73028428d090333d588f5e664fe69358938c/contract";
import endContract from "../../snapshots/ed2a784ea2890080af752f4b760b73028428d090333d588f5e664fe69358938c/contract.json" with { type: "json" };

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
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
