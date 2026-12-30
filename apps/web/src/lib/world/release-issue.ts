import { readFile } from "node:fs/promises";
import path from "node:path";

import type { Outlet } from "@asm/ui/lib/world-stories";

import { getWebLogger } from "@/lib/otel";

import { parseFeed } from "./parser";
import { urls } from "./publisher-input";

const day = 86_400_000;
export function parseReleaseIssue(source: Outlet, raw: string, now: number) {
  const input: unknown = JSON.parse(raw);
  if (
    !input ||
    typeof input !== "object" ||
    !("address" in input) ||
    input.address !== urls[source] ||
    !("checked" in input) ||
    typeof input.checked !== "number" ||
    input.checked > now ||
    input.checked + day <= now ||
    !("xml" in input) ||
    typeof input.xml !== "string" ||
    Buffer.byteLength(input.xml) > 3_000_000
  ) {
    return null;
  }
  const stories = parseFeed(source, input.xml);
  return stories.length ? { checked: input.checked, stories } : null;
}

async function load(source: Outlet) {
  try {
    const raw = await readFile(
      path.join(process.cwd(), ".next", "publisher-cache", `${source}.json`),
      "utf-8"
    );
    const issue = parseReleaseIssue(source, raw, Date.now());
    if (issue) {
      getWebLogger()?.info(
        {
          event: "world.publisher.restore",
          source,
          count: issue.stories.length,
        },
        "Loaded last validated publisher issue"
      );
    }
    return issue;
  } catch {
    // A local issue is optional. Keep the normal live reader active.
    return null;
  }
}

const issues = new Map<Outlet, ReturnType<typeof load>>();
export async function releaseIssue(source: Outlet, now: number) {
  const pending = issues.get(source) ?? load(source);
  issues.set(source, pending);
  const issue = await pending;
  return issue && issue.checked + day > now ? issue : null;
}
