import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

test("message and community handlers log only fixed console messages", () => {
  const routes = new Bun.Glob("{messages,communities}/**/route.ts");
  const unsafe: string[] = [];
  let count = 0;
  for (const route of routes.scanSync({
    cwd: path.join(import.meta.dir, ".."),
  })) {
    const source = readFileSync(
      path.join(import.meta.dir, "..", route),
      "utf-8"
    );
    count += 1;
    for (const call of source.matchAll(
      /\bconsole\.\w+\s*\((?<args>[^)]*)\)/gu
    )) {
      if (!/^\s*"[^"]+"\s*$/u.test(call[1])) {
        unsafe.push(route);
      }
    }
  }
  expect(count).toBeGreaterThan(20);
  expect(unsafe).toEqual([]);
});
