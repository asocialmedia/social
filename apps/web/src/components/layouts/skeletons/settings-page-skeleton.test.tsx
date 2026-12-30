import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import SettingsPageSkeleton, {
  SettingsPanelSkeleton,
} from "./settings-page-skeleton";

test("pending settings tabs reuse only the page's animated center panel", () => {
  const panel = renderToStaticMarkup(<SettingsPanelSkeleton />);
  expect(panel).toContain('aria-busy="true"');
  expect(panel).toContain('aria-label="Loading settings"');
  expect(panel).not.toContain("<aside");
  expect(renderToStaticMarkup(<SettingsPageSkeleton />)).toContain(panel);
});
