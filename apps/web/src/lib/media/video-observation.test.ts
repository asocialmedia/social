import { expect, mock, spyOn, test } from "bun:test";

import { provisionalMaster, watchMasterRevision } from "./video-observation";

test("an active preview discovers a complete master once at a replay boundary", async () => {
  const video = Object.assign(new EventTarget(), {
    currentTime: 15,
    paused: false,
  }) as HTMLVideoElement;
  const reload = mock();
  const fetcher = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n360p.m3u8")
    )
  );
  const stop = watchMasterRevision(
    video,
    "/api/media/fixture/v/hls/master.m3u8",
    reload
  );
  try {
    video.dispatchEvent(new Event("seeking"));
    expect(fetcher).not.toHaveBeenCalled();
    video.currentTime = 0;
    video.dispatchEvent(new Event("seeking"));
    await Bun.sleep(5);
    expect(reload).toHaveBeenCalledTimes(1);
    video.dispatchEvent(new Event("seeking"));
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    fetcher.mockRestore();
  }
});

test("a processing master never restarts playback", async () => {
  const video = Object.assign(new EventTarget(), {
    currentTime: 0,
    paused: false,
  }) as HTMLVideoElement;
  const reload = mock();
  const fetcher = spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response(
        `#EXTM3U\n#EXT-X-SESSION-DATA:DATA-ID="${provisionalMaster}",VALUE="1"\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n360p.m3u8`
      )
    )
  );
  const stop = watchMasterRevision(
    video,
    "/api/media/fixture/v/hls/master.m3u8",
    reload
  );
  try {
    video.dispatchEvent(new Event("seeking"));
    await Bun.sleep(5);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  } finally {
    stop();
    fetcher.mockRestore();
  }
});
