import { expect, test } from "bun:test";

import { urls } from "./publisher-input";
import { parseReleaseIssue } from "./release-issue";

test("a release issue is tied to the configured feed and keeps its actual check time", () => {
  const checked = Date.now() - 5000;
  const raw = JSON.stringify({
    checked,
    address: urls.nasa,
    xml: "<rss><channel><item><title>Launch</title><link>https://example.org/launch</link></item></channel></rss>",
  });
  const issue = parseReleaseIssue("nasa", raw, Date.now());
  expect(issue?.checked).toBe(checked);
  expect(issue?.stories).toHaveLength(1);
  expect(parseReleaseIssue("bbc", raw, checked)).toBeNull();
  expect(parseReleaseIssue("nasa", raw, checked - 1)).toBeNull();
  expect(parseReleaseIssue("nasa", raw, checked + 86_400_000)).toBeNull();
});

test("a release fallback rejects empty editions and HTML masquerading as XML", () => {
  const now = Date.now();
  const parse = (xml: string) =>
    parseReleaseIssue(
      "nasa",
      JSON.stringify({ checked: now, address: urls.nasa, xml }),
      now
    );
  expect(parse("<rss/>")).toBeNull();
  expect(() => parse("<!DOCTYPE html><html>Unavailable</html>")).toThrow();
});
