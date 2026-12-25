import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

let birthdayChangesLeft: number | undefined;
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({
    settings: { preferences: { birthdayChangesLeft } },
    ready: true,
    isSaving: false,
  }),
}));
const { BirthdayCard } = await import("./birthday-card");

test("a new birthday starts with three empty custom controls", () => {
  birthdayChangesLeft = undefined;
  const html = renderToStaticMarkup(<BirthdayCard />);
  expect(html.match(/role="combobox"/g)).toHaveLength(3);
  expect(html).not.toContain('type="date"');
  expect(html).not.toContain("View birthday");
  expect(html).toContain("Save birthday");
});

test.each([0, 1, 2])(
  "a saved birthday stays hidden with %i changes left",
  (left) => {
    birthdayChangesLeft = left;
    const html = renderToStaticMarkup(<BirthdayCard />);
    expect(html).toContain("Birthday hidden");
    expect(html).toContain("View birthday");
    expect(html.includes("Edit")).toBe(left > 0);
    expect(html).not.toContain('role="combobox"');
  }
);
