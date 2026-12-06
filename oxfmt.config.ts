import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    ".cursor/skills/**",
    ".devin/skills/**",
    "packages/db/prisma/migrations/snapshots/**",
  ],
});
