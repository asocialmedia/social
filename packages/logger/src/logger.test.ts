import { expect, test } from "bun:test";

import { logger } from "./logger";

test("writes log levels through the lazy logger", () => {
  logger.level = "debug";
  try {
    expect(logger.level).toBe("debug");
    expect(logger.isLevelEnabled("debug")).toBe(true);

    logger.level = "silent";
    expect(logger.level).toBe("silent");
    expect(logger.isLevelEnabled("fatal")).toBe(false);
  } finally {
    logger.level = process.env.LOG_LEVEL ?? "info";
  }
});
