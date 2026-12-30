# Reading federated communities

The Communities tab on web and mobile starts on **All**. Open the source menu in the discovery header to switch between **All**, **ASM** and **Lemmy**. The menu uses the same controls as Home and keeps its selection separate from the Home feed.

ASM and Lemmy share community card and page layouts. The Lemmy logo and original handle identify federated communities. Their subscriber, activity and post counts come from upstream. Membership, Aura, creation and posting remain exclusive to ASM. The handle identifies the hosting server even when another server supplied the listing.

The community header offers a black and white **Visit on Lemmy** link to the verified community address. Posts use ASM’s link embed with upstream metadata and proxied images. Replies use the Eddie thread layout without native actions. About and Rules appear in cards on the right, accessible from the community toolbar on narrower screens. Both clients split explicitly labeled rules out of the upstream Markdown sidebar. When the text has no identifiable rules section, the entire sidebar stays in About.

![Public community reads, policy checks and image delivery](federated-communities.svg)

## Discovery and navigation

On the unfiltered **All** and **Lemmy** views, **Popular on Lemmy** ranks by subscriber count and **Most active this month on Lemmy** ranks by monthly active users. Each section shows up to 12 communities from the same eligible directory. A community can qualify for both and counts once in the grid. These sections disappear during search and category filtering. ASM’s Joined, Trending and Growing lists retain their own ranking.

Both clients keep the Lemmy directory in memory for up to five minutes after leaving it. A matching viewer and preference scope can reuse it immediately. After 30 seconds, returning can trigger a background refresh. Threads and previews remain short lived. Signed-in readers get up to five recent shortcuts from the last twelve eligible community or post visits in session memory. Opening a shortcut repeats the normal access checks. The sidebar reports Lemmy subscriber and activity figures separately from native community stats.

**Share** opens the regular sharing dialog for the public discussion URL. **Post on asocialmedia** opens a global ASM draft with a removable Lemmy card showing the source, title and author. On submission the composer adds the verified discussion URL once to the caption. The resulting link post belongs to ASM. No write goes to Lemmy.

### Private bookmarks

The neutral up arrow shows the upstream score and stays disabled. Signed-in readers can save a post from its card or discussion and find it under **Bookmarks → Lemmy** on either client. The bookmark changes only the reader’s ASM account. It sends no vote, bookmark or credentials to a Lemmy server.

The [bookmark route](../../apps/web/src/app/api/protocols/lemmy/bookmarks/route.ts) verifies the signed post reference through the viewer’s source adapter on save. PostgreSQL stores the canonical post ID and signed reference under a unique user and post pair. Feed and discussion responses include this viewer’s bookmark ID. Each page of six saves resolves the references again under current visibility rules and uses the normal media proxy. Removed, filtered or unreachable posts show an unavailable row. The owner can delete that row by its bookmark ID even when the reference has expired. Account deletion cascades to bookmarks.

### Reading posts

Both readers track canonical post IDs across pages so a rank change cannot repeat a previously displayed post on a later page. Revisiting a page only excludes IDs from earlier pages. If the next cursor changes, the reader discards the old continuation. On mobile, returning to a community or discussion, resuming the app, reconnecting while the screen is visible or pulling to refresh reloads the current page.

Feed cards wait until a post with replies is near the viewport before requesting a preview. The preview uses the same thread lookup, viewer checks and bounded upstream reads as the discussion. Clients verify the canonical post ID and mature-content status before display. Failed previews disappear quietly. Directory failures keep available cards visible and offer a retry alongside the error illustration.

The two directory requests run independently. `/api/communities` continues to serve native data. `GET /api/protocols/lemmy` uses the [Lemmy source adapter](../../apps/web/src/lib/protocols/lemmy-source.ts). The adapter has discovery, lookup, thread and image operations. It never creates native rows, sends account credentials upstream or contributes candidates to Home ranking.

| Request to Web | Result |
| --- | --- |
| No query | Public directory and a partial-result flag. Both clients filter the returned cards by the visible ASM categories, title, handle and description. Search terms stay on the client for this directory. |
| `community` and optional `sort`, `cursor` | Community profile, upstream sidebar or description, and up to 20 posts. Sort by active, hot, new or top. Both clients replace the visible page. Previous, Next and up to five page numbers navigate the known cursors. Changing sort or viewer settings resets pagination. |
| `preview` | A signed post reference returns up to two highest-scoring top-level comments from the visible discussion sample. Each plain-text excerpt is limited to 240 characters. |
| `post` | Post, community and up to 50 connected comments. The root is depth zero and the deepest displayed reply is depth five. Missing or filtered parents exclude their subtrees. A partial thread retains the post and a link to the original. |

The [reader](../../packages/protocols/src/lemmy-reader.ts) selects one activity listing and one subscriber listing, each capped at 50. Four fixed community lookups supplement categories and include PieFed and Mbin communities already federated into a seed. Changing the seeds or curated names is a reviewed code change. Clients cannot submit an instance URL. The integration runs no ActivityPub inbox, relay or crawler.

Community and author identities use the canonical ActivityPub URL (`ap_id`, or `actor_id` on v3). Posts and comments use `ap_id`. Counts from two copies are never added together. Web signs the seed, type, local lookup number and canonical identity digest using a domain-separated signature with the existing internal token. A numeric ID alone cannot open a record. Web checks the returned identity again. Cursors are bound to the community and sort. Rotating the internal token invalidates existing reader links and cursors.

## Read limits and failures

Web calls the authenticated internal `GET /v1/lemmy` on the existing [Protocols coordinator](../../apps/protocols/src/discovery/lemmy-resource.ts). Only the coordinator makes anonymous Lemmy API requests. It probes the v4 community list and selects v3 on a missing endpoint. A missing post never triggers an API downgrade. The version decision lasts one hour per seed. Redirects are refused. Reads have a 4.5 second deadline and a 2 MiB response cap.

The coordinator admits eight concurrent reads and up to 24 queued reads. Shared Redis leases coalesce identical work. Public responses up to 512 KiB can be cached for 45 seconds with an 8 MiB local cache. Each seed has a separate Redis budget of 90 requests per minute with a burst of 16. A 429 cools down that origin on the coordinator. One failed source leaves other listings visible. Losing all sources produces a retry state. The native directory never waits for these calls.

## Moderation and images

Web serves private, uncached responses. It checks public visibility, removal, deletion, creator and community bans, ASM hidden targets, viewer blocks, avoided topics and explicit content preferences. Guests cannot opt in. Both clients scope results by viewer and preference state. When Web observes a withdrawal or mature label it records a 90-second restriction to cover older cached pages and image references. Upstream changes can remain unseen until a fresh read. Markdown becomes bounded text runs with optional public HTTPS links. No raw HTML or inline image loader runs.

Web substitutes `/api/media/lemmy` paths for icons, banners and post previews. The proxy checks the signed target, slot, revision and viewer. It can reuse a public record for 30 seconds within a bounded 3 MiB cache. A miss requires a new lookup. The [guarded downloader](../../apps/web/src/lib/protocols/guarded-protocol-image.ts) validates DNS and connection addresses, disables redirects, limits bytes and pixels, and re-encodes a JPEG. Up to twelve requests run at once and 48 more can wait six seconds for capacity. The overall request budget is sixteen seconds. Concurrent requests for the same asset share work. A Lemmy pointer can live for fifteen minutes and its bytes for another thirty seconds. The verdict and current viewer eligibility are checked on every delivery. Missing or corrupt bytes trigger a budgeted refetch even if the pointer survives. A withheld image falls back to a placeholder. The `lemmy.media` event records the request stage, thumbnail outcome and queue depth without a signed URL. Media receives a digest reference and text through the existing safety queue. The worker reads cached bytes and verifies the digest. Only a safe verdict for those bytes permits display. Pending, unavailable and explicit verdicts withhold the image even when the viewer can read mature text. Direct audio and video playback is outside this reader.

## Rollout and checks

Apply the Lemmy bookmark migration before deploying Web. Deploy the existing Media worker and Protocols coordinator before Web, then update mobile. The reader needs no extra service, new DNS record or Lemmy credential. Set `ASM_LEMMY_READS=0` on Web to disable federated reads and images, or on the coordinator to disable upstream API reads. Native reads stay independent.

Check the directory as a guest and with explicit content disabled. Open a federated community, change sort, advance a page and open a discussion. Confirm that a tampered reference fails and that an unavailable image leaves the text readable. Check the gateway event for `/api/protocols/lemmy` and compare partial responses with coordinator errors. The directory is a snapshot of what the seeds know. Federation lag and local server policy can affect counts, availability and reply completeness.

Local follows, amplifications, comments and global search remain future work. Linking a Lemmy account and writing upstream would require a separate account flow for Lemmy JWTs.
