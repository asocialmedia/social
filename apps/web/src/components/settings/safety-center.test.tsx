import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));
const { SafetyCenter } = await import("../safety-dialog");

test("Safety center groups both actions in one card with descriptive rows", () => {
  const html = renderToStaticMarkup(<SafetyCenter />);
  expect(html).toContain("Safety center");
  expect(html.match(/surface-3d/g)).toHaveLength(3);
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toContain("Blocked accounts");
  expect(html).toContain("ASM and Bluesky");
  expect(html).toContain("Reports and account status");
  expect(html).toContain("moderation decisions and appeals");
});
