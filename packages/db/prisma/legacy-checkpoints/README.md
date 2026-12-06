# Legacy Prisma checkpoint normalization

Production checkpoint `5250d26200dc4cdf6845809e9519810e8c329a6c3dc48725e0f1d897034551f0` predates the Prisma contract serialization update. The immutable fixture comes from repository history before migration consolidation (`9c98ab02^`).

Its storage schema equals canonical checkpoint `303da6f25f5f290f4c76847fefe653d147231513cabf82a5978ee533b51a16dc`. Native type names became data-type identifiers, and array cardinality gained explicit element nullability. The checkpoint test compares every storage entry after those representation changes.

`rc26-hashes.json` maps pre-upgrade storage hashes to the same checkpoints in Prisma's new hash format. When the deploy finds a known legacy hash in `prisma_contract.marker` or `prisma.signatures`, Prisma verifies the corresponding snapshot and signs it without advancing the repository ref. The regular migration command then applies any pending migrations. An unknown hash follows the normal migration path.

Keep this frozen fixture outside the migration graph; current Prisma cannot deserialize its obsolete contract format as a migration predecessor.
