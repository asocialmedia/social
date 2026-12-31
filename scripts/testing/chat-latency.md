# Chat latency baseline

Run from the repository root with Docker running and the generated database contract up to date. The client suite uses headless Chrome. Set `CHROME_PATH` if Chrome is installed outside `/usr/bin/google-chrome`.

```sh
bun scripts/testing/chat-login-latency.ts --clients
ASM_BENCH_RTT_MS=50 bun scripts/testing/chat-login-latency.ts --clients
```

Omit `--clients` to run the service benchmarks alone. The runner creates disposable accounts and containers. Keep builds and type checks idle while measuring. Compare repeated runs on the same machine.

## What the client tests measure

- **Send** starts with a prepared conversation key and ends when the client parses the acknowledgement. The native test includes the conversation refresh in the thread screen. Both clients encrypt and post the ciphertext. They alternate between fetching settings on demand and using an already verified retention version from a setup request. The test checks the returned ID and ratchet index.
- **Read** fetches the latest 20 messages over loopback HTTP and decrypts them sequentially. It checks every ID and plaintext in order. Separate route tests cover a recipient read and a 1,000-row transcript.
- **Delay** adds one fixed wait per client HTTP request, outside the route timers. It models round-trip latency only. It does not simulate packet loss, bandwidth limits or connection establishment.

The web test runs the web client in Chrome. The native test runs the mobile client and its crypto implementation under Bun on the host. Both call real route handlers with a test session and disposable PostgreSQL and Redis. Neither mounts the UI. These numbers exclude sign-in, cold key recovery, app startup, rendering, optimistic bubbles and realtime delivery to another device. Measure those separately on a device before drawing conclusions about perceived speed.

Each client sends 20 distinct messages. The first two warm up one send per strategy. The remaining 18 alternate between checking lifecycle and using the verified snapshot, giving nine timed samples per strategy. Reads have two warmups and 24 timed samples. At nine samples p95 is the maximum.

## Verification after the chat and cache fixes

Both commands above passed all eight benchmark tests with 1,559 assertions per run. Gradle and the emulator were stopped. Desktop indexing remained active. Values are medians in milliseconds with the observed range in parentheses.

| Client | Added delay per request | Read settings each send | Reuse verified settings | Read and decrypt 20 |
| --- | --: | --: | --: | --: |
| Mobile under Bun | 0 ms | 40.69 (37.58–48.97) | 41.35 (36.74–48.71) | 12.72 (8.87–19.80) |
| Mobile under Bun | 50 ms | 195.14 (193.34–208.46) | 141.60 (135.55–156.90) | 63.75 (59.58–103.31) |
| Chrome | 0 ms | 47.00 (36.50–64.70) | 38.10 (31.60–73.60) | 12.90 (9.50–26.60) |
| Chrome | 50 ms | 142.10 (132.70–160.90) | 84.80 (81.90–101.50) | 65.80 (62.30–72.70) |

With 50 ms added per request, reusing verified settings saved 53.54 ms on mobile and 57.30 ms on web. The mobile loopback medians differed by less than a millisecond and the ranges overlapped. The result supports avoiding one request on a delayed connection. It does not establish faster encryption or smoother scrolling.

### Android scroll measurement

Put the Android app in the foreground on a populated, scrollable portrait screen. Avoid a visible keyboard or dialog. Use the same starting position and content for comparisons. Set the target serial and package explicitly for a side-by-side test build.

```sh
export ANDROID_SERIAL=emulator-5554
export ASM_SMOKE_PACKAGE=cc.asocialmedia.mobile.latency
bun apps/mobile/scripts/smoke/native-scroll-frames.ts
```

Use `--inverted` for an inverted message thread and unset `ASM_SMOKE_PACKAGE` for the official app. The script resets Android's frame counters and performs two pairs of opposing 380 ms swipes. It checks foreground focus before each swipe. Verify that content moves on the selected screen. Frame percentiles describe rendering over this window, including settling and other animations. They do not measure the interval from a touch to its first visible response.

### Emulator verification

The x86_64 emulator used four virtual cores, 3,584 MiB of RAM and host graphics. The build had finished before these samples. Desktop disk contention was still present. These observations describe this emulator only.

- On the signed-in 0.6.42 ARM64 release under translation, a Home swipe run recorded 17 janky frames out of 140 (12.14%), with a 28 ms median and 32 ms p95. Three runs in the same populated chat recorded 4/214, 4/205 and 4/204 janky frames. Median and p95 were 16 ms in each chat run. Startup and navigation frames were excluded.
- Opening that chat displayed the existing JPEG between 1.32 and 1.90 seconds after the tap, then between 0.71 and 1.34 seconds on immediate reopen. Each interval spans the last negative screenshot and the first matching capture. The image was already present on the server. Cache state was uncontrolled.
- The separate x86_64 release-mode APK used the messaging fixes through `630476c46` with a local test signature. Android reported 1,985 ms to initial display after installation and 980 ms on a subsequent process cold start. The startup smoke test found enabled controls. These signed-out observations cannot establish a change in authenticated chat performance.

### Signed-in Android verification

The same x86_64 emulator ran a release-mode build from `15e900ce9` in a disposable session using the official application ID and a local test signature. Google sign-in succeeded. The side-by-side package had received a forbidden response during browser sign-in. No server authorization changes were made. These tests used the deployed backend with the local Android changes. The server and web changes were still local.

| Observation | Measured time |
| --- | --- |
| Process cold start after login, initial Android display | 1.106 s |
| Communities to cached inbox, known conversation row visible | 0.33–0.88 s, 0.30–0.80 s, 0.58–1.05 s |
| First thread open in this install, existing JPEG visible | 1.53–2.08 s |
| Immediately reopening the thread, existing JPEG visible | All three intervals fell within 0.35–0.93 s |
| Thread open after process restart, existing JPEG visible | 0.41–0.97 s |
| Tap inline JPEG to matching fullscreen image | 0.03–0.62 s |

The tap intervals use the start of the last negative screenshot and the end of the first positive screenshot, rounded outward. Initial display comes from Android's activity launch timer. The images were already on the server. None of these measures a new upload or the time for another device to receive it.

| Four-swipe window           |    Janky frames |     Median |        p95 |
| --------------------------- | --------------: | ---------: | ---------: |
| Thread, three runs combined |  12/615 (1.95%) | 16 ms each | 16 ms each |
| Communities                 |   6/208 (2.88%) |      16 ms |      16 ms |
| Home                        | 18/144 (12.50%) |      28 ms |      38 ms |

Two keyboard cycles kept the composer and send control 30 pixels above the keyboard and restored the original layout after dismissal. The thread's steady scrolling was similar to the translated release. Home still had more missed frames. Different CPU architectures, content, disk activity and cache histories limit comparisons. The repeat-open photo intervals overlap the earlier release observation. They do not prove a device speedup.

## Verified settings and acknowledgement

In one local run with a fixed 50 ms delay per request, both clients acknowledged sends faster when they reused verified settings. Each pair used the same authenticated thread, encryption, server and pool. A skipped request accounts for 50 ms plus roughly 5 ms of lifecycle handler time. The server still checks retention and membership in the write transaction.

| Client | Read settings each time, median (range) | Reuse verified settings, median (range) | Read and decrypt 20, median (range) |
| --- | --- | --- | --- |
| Android client under Bun | 196.49 ms (192.23–220.77) | 139.85 ms (134.00–157.66) | 64.14 ms (60.03–72.37) |
| Web in Chrome | 142.10 ms (137.00–156.00) | 87.30 ms (79.50–91.80) | 64.60 ms (60.00–71.80) |

All eight benchmark tests passed. Each client made 11 lifecycle requests including setup, 20 POSTs and 26 transcript reads. The native client also made 20 detail reads. Both clients checked unique acknowledgement IDs and sender indices and verified every returned plaintext and ID in order. These are alternating samples within one local run. The results isolate one round trip. They do not measure handset rendering, production speedup, or the separate removal of duplicate key preparation reads.

## Original local baseline before alternating strategies

One run per delay setting on a Linux host with Bun 1.4.5 and Chrome 159. All eight tests passed in each run. Times are milliseconds. Rust build work overlapped part of the delayed run, so small differences in handler timings are inconclusive.

| Extra delay per request | Operation | Samples | Median | p95 | Range |
| --- | --- | --: | --: | --: | --: |
| 0 | Web (Chrome) send to acknowledgement | 18 | 37.40 | 70.30 | 32.80–70.30 |
| 0 | Web (Chrome) fetch + decrypt 20 | 24 | 12.30 | 16.10 | 10.30–19.40 |
| 0 | Native (Bun) send to acknowledgement | 18 | 33.99 | 38.93 | 30.17–38.93 |
| 0 | Native (Bun) fetch + decrypt 20 | 24 | 9.84 | 15.67 | 8.02–17.41 |
| 50 | Web (Chrome) send to acknowledgement | 18 | 146.20 | 160.90 | 134.70–160.90 |
| 50 | Web (Chrome) fetch + decrypt 20 | 24 | 63.00 | 71.50 | 60.90–72.50 |
| 50 | Native (Bun) send to acknowledgement | 18 | 191.13 | 208.46 | 184.71–208.46 |
| 50 | Native (Bun) fetch + decrypt 20 | 24 | 62.63 | 67.92 | 61.10–113.51 |

The test counted two serial requests per web send and three per native send. At 50 ms each, the waits alone account for 100 ms and 150 ms respectively. A read uses a single request. The extra native conversation lookup is a candidate for investigation. Check membership and key rotation freshness before changing that read.

### Service timings without added delay

The DM and Den figures call the route directly. Community timings call the database service. The latest page contains 30 rows from a 1,000-message fixture. Anchored history loads around an older message.

| Operation                  | Samples | Median |   p95 |       Range |
| -------------------------- | ------: | -----: | ----: | ----------: |
| community send             |      24 |  21.16 | 29.44 | 18.67–34.19 |
| community anchored history |      24 |   7.15 | 12.32 |  6.05–15.23 |
| web lifecycle handler      |      18 |   4.22 | 16.16 |  3.08–16.16 |
| web POST handler           |      18 |  27.83 | 57.77 | 25.72–57.77 |
| native detail handler      |      18 |   5.79 |  8.10 |   4.99–8.10 |
| native lifecycle handler   |      18 |   2.67 |  4.22 |   2.41–4.22 |
| native POST handler        |      18 |  23.59 | 26.68 | 21.06–26.68 |
| DM encrypt + send          |      18 |  25.44 | 31.89 | 21.33–31.89 |
| DM read + decrypt 20       |      24 |  11.47 | 16.65 |  8.40–17.42 |
| DM latest 30 of 1000       |      24 |  14.18 | 20.19 | 10.82–21.56 |
| DM anchored history        |      24 |  11.65 | 15.18 |  8.66–19.82 |
| Den encrypt + send         |      18 |  34.46 | 41.39 | 31.96–41.39 |
| Den read + decrypt 20      |      24 |   7.92 | 10.50 |  6.93–13.86 |
| Den latest 30 of 1000      |      24 |   7.27 |  9.35 |   6.37–9.49 |
| Den anchored history       |      24 |   9.90 | 12.59 |  8.11–17.08 |

## Deployed web observations

Measurements from one signed-in in-app browser session on asocialmedia.cc. The session used normal browser caching. Responses for the observed private images had private, no-store cache control. No production identifiers or message contents are recorded here.

Five full reloads of the same DM reached a known visible plaintext row in 3.020, 2.278, 2.355, 4.837 and 2.799 seconds. Median 2.799 seconds. The slowest included a 429 on the conversation list and a 401 on the lifecycle request before successful retries. In all five, the transcript request started 6–9 ms after the successful lifecycle response completed. One initial inbox navigation also recorded a 503 followed by a 200.

One text send displayed its optimistic row within 41 ms. From the start of lifecycle GET through completion of the successful message POST took 1,640 ms, including 528 ms for lifecycle and 1,109 ms for POST. This measures server acknowledgement only.

### Photo upload and display

One 140 × 164 JPEG, 1,800 bytes before the built-in editor saved its default output. No manual edits. Timings start at Save, excluding the picker and editor interaction.

| Stage | Time |
| --- | --: |
| Save to enabled Send button | 4.361 s |
| Initiate / PUT / finalize / status requests | 0.515 / 1.229 / 0.537 / 1.054 s |
| Send lifecycle GET through POST 201 | 1.194 s |
| Send lifecycle start through image transfer completion | 16.905 s |
| Of which image request waiting before network start | 15.007 s |
| Send to first confirmed visible, complete image | ≤19.671 s |
| Reload to visible text / confirmed visible image | 2.648 / 18.615 s |

Save to Send included 6.867 s of operator delay after readiness. Excluding this delay, Save through completed image transfer took approximately 21.3 s. The optimistic message and media request overlapped the POST, so do not add the acknowledgement time again. The sender first confirmed visible pixels within 24.1 s excluding operator delay. Recipient-device display time was not observed.

On two reloads the same thumbnail waited 15.016 and 15.204 s before network start. The first visibility probe missed a partially visible image, so only the second reload gives a reliable visibility observation. Wait is the difference between Network.requestWillBeSent.timestamp and response.timing.requestTime. This isolates the delay before network activity without identifying its cause. The images were lazy-loaded with automatic fetch priority. The browser initially marked the send thumbnail Low. Check scheduling in another browser before attributing the delay to application code.

A separate older attachment returned 404 for both the thumbnail and original after successive waits of 17.175 and 15.004 s. It never displayed. Investigate missing assets separately from successful slow transfers.

## Android release on a physical phone

One Android 17 phone running the published 0.6.42 release on Wi-Fi against production. The user cleared app data and signed in before opening Messages. This tests an empty local chat cache with existing server history. Screen frames carried device timestamps. No screenshot or chat content is included here.

| Operation | Observation |
| --- | --- |
| First Messages tap | Empty list controls after 0.51 s, then a connection error. Four conversations eventually appeared. The error was still present 13 s after a retry. |
| First thread open | Visual transition within 0.13 s. The known photo did not appear during 24.9 s of observation. The app reported a connection error. |
| Manual thread retry | Error still present after 20 s. The app subsequently displayed an empty conversation prompt even though history existed. |
| Reopen after retry | No matching photo within 14 s. Message rows eventually returned with a pending image. |
| New photo sent from web while the phone had the DM open | One successful POST and media link. The native thread still had the previous two image controls after 49 s. The newly uploaded JPEG was not observed. This measures same-account sync across devices. |
| Repeat open with local state retained | Still on Opening conversation at 62 s. Stopped that trial by restarting the app process. |
| Process restart | Android reported initial activity display at 546 ms. The thread still showed a connection error roughly 35 s later. |

These failed samples are lower bounds on waits, not successful latency percentiles. Wi-Fi diagnostics varied, including one missed ping out of three and a later four of four replies. Ping does not establish API health. The release UI exposes a shared error for identity, detail and transcript failures. The specific failed request cannot be identified from that error alone.

The native lifecycle boundary waits for options and a snapshot before mounting the thread. The lifecycle fetch receives a cancellation signal but has no explicit elapsed time limit in the client wrapper. Instrument lifecycle start, completion, cancellation and retries alongside identity, conversation detail, transcript fetch and image display before targeting a particular cause.
