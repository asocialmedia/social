// oxlint-disable-next-line typescript/triple-slash-reference -- Standalone deployment bundles import SQL as text.
/// <reference path="../../packages/db/sql.d.ts" />
import { Client } from "pg";

import markerSql from "../../docker/prisma-marker.sql" with { type: "text" };
import convertedCheckpointHashes from "../../packages/db/prisma/legacy-checkpoints/rc26-hashes.json" with { type: "json" };

export const LEGACY_PRISMA_CHECKPOINT =
  "5250d26200dc4cdf6845809e9519810e8c329a6c3dc48725e0f1d897034551f0";
export const CANONICAL_PRISMA_CHECKPOINT =
  "303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc";

const checkpointConversions = new Map(
  Object.entries(convertedCheckpointHashes)
);
checkpointConversions.set(
  LEGACY_PRISMA_CHECKPOINT,
  CANONICAL_PRISMA_CHECKPOINT
);

const legacyMarkerSql =
  'SELECT core_hash AS "storageHash" FROM prisma_contract.marker WHERE space = $1';

export async function readPrismaCheckpoint(
  query: () => Promise<{ rows: { storageHash: string }[] }>
): Promise<string | null> {
  try {
    const result = await query();
    return result.rows[0]?.storageHash ?? null;
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "42P01"
    )
      return null;
    throw error;
  }
}

export async function upgradeLegacyPrismaCheckpoint(dependencies: {
  readMarker: () => Promise<string | null>;
  signVerifiedCheckpoint: (hash: string) => Promise<void>;
}): Promise<boolean> {
  const oldHash = await dependencies.readMarker();
  const newHash =
    oldHash === null ? undefined : checkpointConversions.get(oldHash);
  if (!newHash) return false;
  await dependencies.signVerifiedCheckpoint(newHash);
  return true;
}

if (import.meta.main) {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const upgraded = await upgradeLegacyPrismaCheckpoint({
      readMarker: async () =>
        (await readPrismaCheckpoint(() =>
          client.query<{ storageHash: string }>(markerSql, ["app"])
        )) ??
        (await readPrismaCheckpoint(() =>
          client.query<{ storageHash: string }>(legacyMarkerSql, ["app"])
        )),
      signVerifiedCheckpoint: async (hash) => {
        const child = Bun.spawn(
          [
            process.execPath,
            "x",
            "prisma",
            "db",
            "sign",
            "--contract",
            hash,
            "--no-advance-ref",
            "--force",
          ],
          {
            stdout: "inherit",
            stderr: "inherit",
          }
        );
        if ((await child.exited) !== 0)
          throw new Error(
            "Legacy checkpoint schema verification failed; refusing to migrate"
          );
      },
    });
    if (upgraded)
      console.log("Verified and converted the legacy Prisma signature.");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
