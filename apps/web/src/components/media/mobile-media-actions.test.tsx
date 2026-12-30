import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { MediaPlaybackDock } from "./media-playback-dock";
import { MobileMediaActions, MOBILE_MEDIA_ICON } from "./mobile-media-actions";

test("mobile media keeps Eddies and voting together with share and bookmark on the right", () => {
  const html = renderToStaticMarkup(
    <MobileMediaActions
      comments={4}
      onOpenEddies={mock()}
      vote={<button type="button">Amplify</button>}
      share={
        <button className={MOBILE_MEDIA_ICON} type="button">
          Share
        </button>
      }
      bookmark={
        <button className={MOBILE_MEDIA_ICON} type="button">
          Bookmark
        </button>
      }
    />
  );
  expect(html).toContain('aria-label="View eddies"');
  expect(html).not.toContain("media-viewer-chip");
  expect(html).toContain(">4</span>");
  expect(html.indexOf("Amplify")).toBeLessThan(html.indexOf("Share"));
  expect(html.indexOf("Share")).toBeLessThan(html.indexOf("Bookmark"));
});

const renderDock = (external: boolean) =>
  renderToStaticMarkup(
    <MediaPlaybackDock
      captions
      external={external}
      onCaptions={mock()}
      onFullscreen={mock()}
      onMute={mock()}
      onPlay={mock()}
      onSeek={mock()}
      onSpeed={mock()}
      onTranscript={mock()}
      state={{
        currentTime: 7,
        duration: 85,
        isMuted: true,
        isPlaying: false,
        playbackRate: 1.25,
        volume: 1,
      }}
      transcript={false}
    />
  );

test("the media dock separates playback from the available video controls", () => {
  const local = renderDock(false);
  expect(local).toContain('aria-label="Play video"');
  expect(local.indexOf("media-play-3d")).toBeLessThan(
    local.indexOf("panel-3d")
  );
  expect(local).toContain("0:07");
  expect(local).toContain("1:25");
  expect(local).toContain('aria-label="Disable captions" aria-pressed="true"');
  expect(local).toContain('aria-label="Transcript"');
  const external = renderDock(true);
  expect(external).not.toContain("captions");
  expect(external).not.toContain("Transcript");
  expect(external).toContain("Unmute video");
  expect(external).toContain("Playback speed");
  expect(external).toContain("Fullscreen");
});
