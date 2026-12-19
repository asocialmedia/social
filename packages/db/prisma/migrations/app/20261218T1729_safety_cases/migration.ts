#!/usr/bin/env -S node
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from "@prisma/orm-postgres/migration";

import type { Contract as Start } from "../../snapshots/777bfef8c694e15ab4889f33427db55e272d9f858187b0082e4578fb42873d25/contract";
import startContract from "../../snapshots/777bfef8c694e15ab4889f33427db55e272d9f858187b0082e4578fb42873d25/contract.json" with { type: "json" };
import type { Contract as End } from "../../snapshots/ee2d1c21d92b7b85ace3b2b408328ed5bceb9a536077da8f95bf526cb51e6581/contract";
import endContract from "../../snapshots/ee2d1c21d92b7b85ace3b2b408328ed5bceb9a536077da8f95bf526cb51e6581/contract.json" with { type: "json" };

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: "public",
        table: "safety_cases",
        columns: [
          col("assignedTo", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("category", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("decidedAt", "timestamp(3)", {
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("decidedBy", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("decision", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("detail", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("explanation", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("id", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("reporterId", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("status", "text", {
            notNull: true,
            default: lit("pending"),
            codecRef: { codecId: "pg/text@1" },
          }),
          col("subjectId", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("target", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("version", "int4", {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: "pg/int4@1" },
          }),
        ],
        constraints: [primaryKey(["id"])],
      }),
      this.createTable({
        schema: "public",
        table: "safety_events",
        columns: [
          col("action", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("actorId", "text", { codecRef: { codecId: "pg/text@1" } }),
          col("caseId", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("createdAt", "timestamp(3)", {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: {
              codecId: "pg/timestamp-temporal@1",
              typeParams: { precision: 3 },
            },
          }),
          col("id", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("reason", "text", {
            notNull: true,
            codecRef: { codecId: "pg/text@1" },
          }),
          col("version", "int4", {
            notNull: true,
            codecRef: { codecId: "pg/int4@1" },
          }),
        ],
        constraints: [primaryKey(["id"])],
      }),
      this.addUnique({
        schema: "public",
        table: "safety_cases",
        constraint: "safety_cases_reporterId_target_category_key",
        columns: ["reporterId", "target", "category"],
      }),
      this.addUnique({
        schema: "public",
        table: "safety_events",
        constraint: "safety_events_caseId_version_key",
        columns: ["caseId", "version"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_cases",
        index: "safety_cases_reporterId_createdAt_id_idx_8cb65fa7",
        columns: ["reporterId", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_cases",
        index: "safety_cases_status_createdAt_id_idx_ffb42ad8",
        columns: ["status", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_cases",
        index: "safety_cases_subjectId_createdAt_id_idx_5d4e2dc0",
        columns: ["subjectId", "createdAt", "id"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_cases",
        index: "safety_cases_target_createdAt_idx_8ce3ca40",
        columns: ["target", "createdAt"],
      }),
      this.createIndex({
        schema: "public",
        table: "safety_events",
        index: "safety_events_actorId_idx_a58f6b4b",
        columns: ["actorId"],
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_cases",
        foreignKey: {
          name: "safety_cases_reporterId_fkey",
          columns: ["reporterId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "setNull",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_cases",
        foreignKey: {
          name: "safety_cases_subjectId_fkey",
          columns: ["subjectId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "setNull",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_events",
        foreignKey: {
          name: "safety_events_actorId_fkey",
          columns: ["actorId"],
          references: { schema: "public", table: "users", columns: ["id"] },
          onDelete: "setNull",
        },
      }),
      this.addForeignKey({
        schema: "public",
        table: "safety_events",
        foreignKey: {
          name: "safety_events_caseId_fkey",
          columns: ["caseId"],
          references: {
            schema: "public",
            table: "safety_cases",
            columns: ["id"],
          },
          onDelete: "cascade",
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
