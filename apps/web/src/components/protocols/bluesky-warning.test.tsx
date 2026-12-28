import { expect, mock, test } from "bun:test";

import type { BlueskyLabels } from "@asm/protocols/discovery";
import { renderToStaticMarkup } from "react-dom/server";

let preferences: BlueskyLabels = {};
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => ({
    ready: true,
    scope: "test",
    settings: { preferences: { blueskyLabels: preferences } },
  }),
}));
const { BlueskyWarning } = await import("./bluesky-warning");

function render(labels: BlueskyLabels) {
  preferences = labels;
  return renderToStaticMarkup(
    <BlueskyWarning item={{ quote: { author: { labels: ["harassment"] } } }}>
      <p>Quoted content</p>
      <video src="https://video.example/clip.mp4">
        <track kind="captions" src="captions.vtt" />
      </video>
    </BlueskyWarning>
  );
}

test("nested warnings keep text and media unmounted until reveal", () => {
  const hidden = render({});
  expect(hidden).not.toContain("Quoted content");
  expect(hidden).not.toContain("Show content");
  const warning = render({ abuse: "warn" });
  expect(warning).toContain("Show content");
  expect(warning).not.toContain("Quoted content");
  expect(warning).not.toContain("clip.mp4");
  expect(render({ abuse: "show" })).toContain("Quoted content");
});
