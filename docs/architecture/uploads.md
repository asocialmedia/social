# Media uploads

Fleets and Gusts share the post attachment pipeline. The composer enforces the Gust video rule and passes the selected audio overlay separately. Replies use the comment attachment policy. The web and mobile clients upload bytes to object storage directly.

| Step | Behavior | Failure signal |
| --- | --- | --- |
| Initiate | Web validates ownership, purpose, quota and size. A deduplication hit can return an existing media ID. | A video over 1 GiB receives HTTP 413. Message attachments also have a separate 500 MiB aggregate limit. |
| Transfer | Files up to 64 MiB use one PUT. Larger videos start with two concurrent 16 MiB PUTs. Slow parts and retries reduce concurrency to one. Two fast completions can raise it to three. Initiation includes the first 64 part URLs. | A nonempty part can fail with BadDigest if a signer assumes an empty body. Browsers must also be able to read the ETag response header. |
| Assemble | Web checks the ordered list of parts and asks storage to complete the upload. A failed completion can be retried using the existing session. | On an ambiguous result, Web checks the final object's size before reporting failure. |
| Finalize | Web verifies storage and moves the upload into quarantine. A repeated finalize can restore a missing scan job without a second quota charge. | A queued post may exist before its attachment is playable. |
| Scan | The media worker streams private bytes through Rust to disk and ClamAV in one pass. It checks the actual file type, size and scanner verdict. | A failed scan keeps bytes private. A detected threat rejects the upload. |
| Publish | The worker applies metadata and provenance rules, hashes the resulting bytes and stores the playable original. Derivatives and analysis run separately. | Check the media status before investigating encoding. A missing derivative and a failed transfer have different recovery paths. |

## Video playback during processing

After the poster, the worker publishes the lowest HLS rendition before the progressive MP4. A generation uses up to four concurrent object writes. Each master is written last, after its referenced playlists and segments. The first publication commits the master row and playback flag together. An upgrade keeps the existing ladder available until the replacement is complete. Failure cleanup checks the master reference for every child in that generation. Compare the first and final `media.hls.published` events by media ID, level count and elapsed milliseconds.

The temporary master carries a processing marker. The Web player checks again on replay, up to six times. Playback samples report startup time, stalls, emergency fragment aborts and dropped frames to the authenticated same-origin playback endpoint. OpenObserve records these as `media.playback` without a media or viewer identifier in the sample. A depleted adaptive buffer can stop advancing without a fatal error. Both players time the stall and restore the current position on progressive fallback.

Web revalidates public master playlists on every reuse. The ETag covers the response after generation pinning, so adding renditions at the same key invalidates the previous master. Playlist requests return the complete rewritten document. Segments retain byte-range support.

A stalled Web viewer asks the H.264 variant route for availability, using the same visibility and membership checks as playback. The response contains only two booleans and is never cached. On a new rendition the player resumes at its previous position. Probes stop on pause or recovery and are limited to nine per player. A fatal adaptive playback error falls back to H.264.

## Small images and GIFs

When an authenticated user starts an upload, the web client asks the browser to open an anonymous connection to the configured public HTTPS storage origin while it hashes the file and requests a signature. The hint contains only the origin. It is omitted when the public endpoint is unset. A browser can ignore it without changing the signed PUT.

After the rate limits pass, the API reads processing capacity and storage usage concurrently. The API generates the upload UUID and random quarantine key together and stores them in one insert. The client still sends the original bytes directly to storage. All files must pass the same publication checks.

Web waits 500 ms before its first status request. Native checks immediately. Both use short waits of 500 ms and 750 ms before returning to the regular 1.5-second interval or 5-second background interval. A failed request falls back to the regular interval. A successful check still requires the normal access and lifecycle decisions.

In OpenObserve, compare `upload.initiate` and `upload.finalize` using `elapsedMs` and `bytes`. Finalization includes `storageMs` for the object check and `enqueueMs` for the scan handoff. Measure the direct PUT separately on the client. Compare those timings with the worker's `upload.ingest` and `upload.playable` metrics. The latter starts at media row creation and therefore overlaps transfer and finalization.

## Eddie previews and delivery

For native ASM comments, the web and mobile clients show a local image or GIF before transfer completes. The preview belongs to the viewer, post and reply target. It stays in process memory and out of shared feed caches. A full browser reload requires selecting an unfinished file again.

A second tap cannot send a duplicate while the first submission is pending. The comment service claims the finalized image atomically. A failed submit retains the caption and finalized media ID for retry. As the upload starts and again on submit, new clients supply the expected account ID. The server rejects mismatches against the authenticated session. Older clients can omit this field.

Only the author's stream carries the submission UUID. If the HTTP response is lost, an in-flight write can recover from an observed creation event with that UUID, author, post, parent and attachment. The UUID is transient and does not guarantee idempotency after a reload. Redis delivers a notification. Each subscriber gets a fresh projection for that reader, scoped to the requested post. Blocking in either direction suppresses delivery. Attachment reads check current access even when the viewer already has a URL.

The web thread shares realtime state only with composers on the same post. Mobile revisits older loaded threads with processing media alongside its first-page refresh. A local preview can bridge up to 90 seconds of processing after confirmation. Readers get a processing state until publication. The API omits private storage keys, pending descriptions and media from deleted or restricted comments. External discussion APIs still accept text only.

## Video quality and background publishing

Standard prepares eligible post and Gust videos on the device, one encode at a time. Web uses WebCodecs and temporary origin-private storage. Mobile uses the native video compressor. The original remains available for local preview. Original skips client encoding. The source must fit the upload limit in either mode.

The clients skip files below 16 MiB, missing dimensions or duration, and clips with less than 20% predicted savings. They use the original if encoding fails or saves less than 5%. Web also keeps HDR or unsupported tracks intact by falling back. Rebuild the native app when introducing the compressor. A JavaScript update alone cannot install its native modules.

Posts and Eddies can submit after finalization. Their media stays private until approved. After submission the client watches pending attachments for up to 30 minutes and reports failures in the open app. Closing the app ends this feedback. Messages retain their processing checks.

The existing scan queue prioritizes files up to 8 MiB, then files up to 64 MiB, then larger uploads and finally backfills. Jobs already running finish normally. Keep scan capacity and queue age under observation during sustained bursts of small uploads.

## Preserving source credentials

Before Standard encoding, web and mobile inspect MP4 and MOV container metadata, seeking past media payloads. They send the original for C2PA or XMP markers, unknown boxes, unsupported formats, incomplete reads or metadata exceeding 4 MiB. This check selects a transfer mode only. The worker independently inspects the private upload before stripping metadata. XMP source IDs and AI labels are hints and do not establish identity or certificate trust.

Signing requires `MEDIA_C2PA_STAMP=1` and a readable `chain.pem` and `key.pem` pair mounted under `/run/secrets/asm-media` or configured together via `MEDIA_C2PA_CERT_PATH` and `MEDIA_C2PA_KEY_PATH`. When a source has a C2PA manifest, both signers import it from the original as a parent ingredient and sign the sanitized output. Parent manifests may contain their own attribution. Without signing, the public remux may lose the source manifest. The worker logs configuration at startup and reports each successful stamp separately.

The public `/verify` page checks embedded credentials on the device. It requires a valid active signature, a matching content hash, a chain to the dedicated Asocialmedia root and a signed platform assertion. Direct messages and view-once uploads are excluded from account signing. See [private media signing](../../apps/media/README.md#private-media-signing-authority) for key custody and rollout.

## Local verification

Build the [Rust ingest worker](../../crates/media-ingest/src/main.rs) with `cargo build --release -p asm-media-ingest` before integration tests. See the [media worker guide](../../apps/media/README.md#upload-transport-and-scanning) for scanner settings.

For a large-file check, use a disposable user and isolated storage, queue, database and antivirus services. Exercise a file just over 64 MiB and a 1 GiB file. Confirm that the last part has the correct size, replay completion, and verify a single quota charge. Record the time to quarantine separately from the time to READY. Compare the downloaded private copy with the upload before metadata removal changes the file. Check the published file with ffprobe.

In the December 2026 local audit, a synthetic 510-second MP4 padded with a valid free box to exactly 1 GiB reached quarantine in 1.87 seconds and READY in 112.73 seconds. The test called the API handlers with a fixture session and invoked the scan worker directly after verifying the queued job. These timings exclude the public network, normal queue wait and the device UI. The scanner dominated elapsed time. Keep the scan gate in place when investigating latency.

Set `ASM_TEST_GIB_UPLOAD=1` in the isolated test environment to run the upload initiation integration test with 64 real 16 MiB parts. Its default fixture exercises a one-byte final part. The test stops at quarantine and checks scan priority again after recovering a lost job.

In a separate local Chrome test an 11-second H.264/AAC clip went from 24.37 MB to 3.15 MB at 1280×720. Rust ingest and a cold ClamAV scan took 3.90 seconds on the original and 0.42 seconds on the smaller file. These timings exclude encoding and network time. Repeated scans of the same original took about 0.12 seconds with the daemon cache warm. New content still needs a full scan.

For the 1 GiB boundary check with a valid MP4 and padding, Rust ingest plus ClamAV took 113.43 seconds cold and 2.03 seconds warm. Both copies matched the input byte for byte. Padding exercises the byte limit, not the cost of decoding a long recording. The local scanner budget is four minutes, leaving one minute for transfer and worker overhead under the default five-minute deadline.

For the browser regression test, set `CHROME_PATH` to Chrome and `ASM_TEST_VIDEO_PATH` to a local high-bitrate SDR video larger than 16 MiB and run `bun test apps/web/src/lib/media/prepare-video.integration.test.ts`. The test verifies playback metadata and checks temporary storage after successful and cancelled conversions.

### Browser benchmark

An eight-minute synthetic H.264/AAC file made by looping the same 720p clip contained 1,072,141,638 bytes without padding. Chrome sent real signed multipart PUTs to local RustFS. The test harness supplied the initiation and completion responses, assembled the objects, and checked that the downloaded Original matched the source. Both outputs retained video and audio for the full duration.

| Mode | Bytes sent | Parts | Preparation and upload | Rust ingest and cold scan | Sum |
| --- | --: | --: | --: | --: | --: |
| Standard | 138,143,568 | 9 | 26.68 s | 7.29 s | 33.97 s |
| Original | 1,072,141,638 | 64 | 19.27 s | 84.39 s | 103.66 s |

The sum combines separately timed stages. It excludes normal queue wait, publication and derivative processing. Standard spent about 24 seconds preparing this clip before upload. On a fast connection Original can therefore be quicker to submit. On slower connections the smaller transfer can save time before submission too.
