import "dotenv/config";
import {
  defineConfig as definePostgresConfig,
  postgres18,
  postgresDriver,
} from "@prisma/orm-postgres/config";
import { definePrismaConfig } from "prisma/config";

const config: ReturnType<typeof definePrismaConfig> = definePrismaConfig({
  orm: definePostgresConfig({
    contract: {
      path: "prisma/contract.prisma",
      requiredCapabilities: [...postgres18, ...postgresDriver],
    },
    db: {
      connection: process.env.DATABASE_URL,
    },
    migrations: {
      dir: "prisma/migrations",
    },
    output: "generated/prisma",
  }),
});

export default config;
