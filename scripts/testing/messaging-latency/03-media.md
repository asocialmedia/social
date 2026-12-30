# Messaging media audit

Reviewed the messaging paths in checkout `dedcdc4f5` alongside the [recorded benchmarks](../chat-latency.md). Times are observations from the earlier runs. This review used local code and tests only.

## Android can leave a loading placeholder with no request in flight

**Confirmed failure mode.** The identity provider samples the auth cookie during bootstrap and supplies it only for the current account ([message-identity.tsx, lines 185–192, 251 and 273](../../../apps/mobile/src/features/messages/state/message-identity.tsx#L185)). The [image source helper](../../../apps/mobile/src/features/messages/lib/message-image-source.ts#L18) returns a null source when the account or cookie is missing. This is the correct credential boundary.

[MessageImageContent](../../../apps/mobile/src/features/messages/components/messages-primitives.tsx#L341) renders a skeleton immediately, clears it on display or error and only exposes Retry after an error. With a null source there is no download that can succeed or fail. The Android image implementation treats an empty source as a clear operation (installed Expo Image, `ExpoImageViewWrapper.kt:517`). Until the provider supplies credentials the placeholder can persist indefinitely. Retry after a network error also retries the existing request without explicitly obtaining fresh credentials.

For a valid URL, the installed Expo Image Android loader uses Glide and a client created through `OkHttpClientProvider.createClient()` (`ExpoImageOkHttpClientGlideModule.kt:78–87`). The installed React Native provider defaults to zero connect, read and write timeouts (`OkHttpClientProvider.kt:37–57`). The component itself supplies no display deadline. The source does not prove the APK's effective timeouts or that the image shares a dispatcher with live event streams.

**Effect on the test.** The Android run saw two existing image controls before and after a new web send. The loading label only identifies a pending image. It cannot prove the new message reached the transcript or that the new JPEG was requested. The 49-second lower bound measures failed cross-device visibility. It cannot be assigned to image transport.

**Remedy.** Split the state into waiting for credentials, requesting, displayed and failed. On a bounded wait, refresh auth once and offer a retry. Record elapsed times for message arrival, decrypt completion, source availability, request start, cache outcome, display and failure, excluding message content, credentials and URLs. Test null credentials, rotation, hung requests and a later successful remount. Keep account isolation.

## Native fetches the original for ordinary image bubbles

[MessageBubble](../../../apps/mobile/src/features/messages/components/message-bubble.tsx#L691) passes the attachment URL through [mediaUrl](../../../apps/mobile/src/features/messages/components/messages-primitives.tsx#L322), which only resolves the host. An ordinary attachment carrying `/api/media/<id>` therefore requests the [published original](../../../apps/web/src/app/api/media/%5BmediaId%5D/route.ts#L79). [Native caching](../../../apps/mobile/src/features/messages/lib/message-image-source.ts#L23) uses an account-specific key and memory plus disk by default. Ephemeral bubbles explicitly opt out. A large original can cost more bytes on first view. This does not explain the tiny test JPEG. Select a sized derivative for large inline images and keep originals for fullscreen use. Preserve the existing ephemeral and view-once rules.

## Web image requests spend most of their time before network start

The initial JPEG request waited **15.007 s** between browser request creation and network start. Reloads showed **15.016 s** and **15.204 s**. The successful initial response took another 1.575 s to reach headers and approximately 0.299 s to finish. The measurement localizes the dominant wait upstream of the HTTP response. It cannot establish the specific browser scheduling policy, host contention or connection limit.

[Album tiles and single images](../../../apps/web/src/components/messages/message-media-album.tsx#L448) both use lazy, unoptimized images with async decoding and no explicit priority (lines 448–461 and 576–591). The single image remains transparent until load and fades in over 200 ms. The 15-second interval at lines 85–99 belongs to view-once receipt polling. Ordinary images have no such timer. Browser evidence showed Low initial priority and a request already created. Lazy loading alone does not prove the subsequent 15-second wait.

Run an isolated comparison with a visible image prioritized, offscreen rows still lazy, and live streams enabled versus disabled in a test environment. Collect browser queue, connection, response and paint times in standalone Chrome and the embedded browser. Keep authorization intact. Do not globally elevate every thumbnail.

[Source selection](../../../apps/web/src/components/messages/message-media-album.tsx#L374) tries a derivative followed by the original on error. The [variant route](../../../apps/web/src/app/api/media/%5BmediaId%5D/v/%5B...path%5D/route.ts#L339) already falls back to the published original for READY rows without a derivative. Both routes can reject an inaccessible row or fail to find the stored object. The two 404 responses for the older attachment do not establish that a derivative was missing. Serial fallback exposed the user to two queue waits totaling about 32 seconds. Trace the authorization and object lookup outcomes internally before changing fallback. Preserve the private no-store policy on protected responses (variant lines 369–374 and [original lines 637–645](../../../apps/web/src/app/api/media/%5BmediaId%5D/route.ts#L637)).

## Upload and display are separate stages

Web [waits for processing](../../../apps/web/src/lib/messages/client.ts#L1406). The [uploader](../../../apps/web/src/lib/media/media-upload-client.ts#L646) initiates the transfer, PUTs bytes, finalizes and polls. Lines 840–860 sleep before the first poll, normally [500 ms](../../../packages/media/src/upload-transfer.ts#L3). The observed 4.36 s to Send readiness included all these stages. Native [serializes staged attachments](../../../apps/mobile/src/features/messages/lib/message-attachment-upload.ts#L28) and [checks status before sleeping](../../../apps/mobile/src/features/media-upload/lib/upload-client.ts#L259). Serial albums cannot explain single-photo timing.

The [message POST](../../../apps/web/src/app/api/messages/conversations/%5Bid%5D/messages/route.ts#L783) already [checks ownership, conversation binding and READY status, then persists the link](../../../packages/db/src/messages/lifecycle.ts#L584). Web also reasserts the link for its own rendered media [after acknowledgement](../../../apps/web/src/components/messages/message-thread.tsx#L5905). Native does this [when opening the viewer](../../../apps/mobile/src/features/messages/components/message-thread-screen.tsx#L806). The extra request costs traffic but does not gate the initial image fetch. Restrict this repair to legacy media once distinguishable. A sender-local preview could avoid waiting for a private re-download, provided the preview is revoked on removal, expiry, logout or conversation change.

## Verification

`bun test apps/mobile/src/features/messages/lib/message-image-source.test.ts apps/web/src/lib/utils/image-url.test.ts` passed 25 tests with 66 assertions. Coverage includes null credentials, account isolation, credential rotation, and derivative URL selection. It does not exercise real scheduling, native display or failed stream delivery.
