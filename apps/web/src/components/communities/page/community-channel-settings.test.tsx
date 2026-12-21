import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import CommunityChannelSettings from "./community-channel-settings";

test("channel settings group posting controls and use a custom slow mode picker and position stepper", () => {
  const html = renderToStaticMarkup(
    <CommunityChannelSettings
      slug="studio"
      canArchive={false}
      onClose={() => {}}
      onUpdated={() => {}}
      room={{
        archived: false,
        channelType: "TEXT",
        changeSequence: "0",
        id: "general",
        kind: "CHANNEL",
        locked: false,
        name: "General",
        nextSequence: "1",
        parentRoomId: null,
        slug: "general",
        slowModeSeconds: 0,
        sortOrder: 0,
        topic: null,
        visibility: "PUBLIC",
      }}
    />
  );
  expect(html).toContain('role="combobox"');
  expect(html).toContain("Posting permissions");
  expect(html).toContain('aria-label="Increase channel position"');
  expect(html).not.toContain('type="number"');
  expect(html).toContain("Keep at least one channel");
});
