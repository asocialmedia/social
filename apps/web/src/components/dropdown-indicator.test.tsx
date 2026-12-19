import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { MenuSelect } from "./dropdown-indicator";

test("custom indicators preserve the labelled native select, value and options", () => {
  const html = renderToStaticMarkup(
    <MenuSelect id="expiry" aria-label="Expiry" defaultValue="7" disabled>
      <option value="1">Day</option>
      <option value="7">Week</option>
    </MenuSelect>
  );
  expect(html).toContain('<select id="expiry"');
  expect(html).toContain('aria-label="Expiry"');
  expect(html).toContain('disabled=""');
  expect(html).toContain('value="7" selected=""');
  expect(html).toContain("appearance-none");
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain("pointer-events-none");
});
