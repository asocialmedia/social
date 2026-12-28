# Mastodon in the shared feed

**All networks** includes asocialmedia, Bluesky and Mastodon by default on web and supported Android builds. Readers can select each network separately. Bluesky remains the primary external source. A page can contain zero Mastodon posts even when the public servers are healthy.

See [feed delivery](feed-delivery.svg) for ingestion and [recommendations](recommendation-system.svg) for ranking and fallback.

## What a reader can do

| Surface | Behavior |
| --- | --- |
| Home and Explore | Shared cards display the Mastodon mark and full `@name@instance` address. The card opens detail and the author opens an in-app profile. **Open original** goes to the public server. |
| Search and Following | [Search](../../apps/web/src/lib/protocols/mastodon-search.ts) combines eligible inventory with public server results. Following uses authors the reader explicitly followed in ASM. |
| Detail and profile | Open the heart on a post to load actions from the linked home server. Readers can favourite, boost, follow the author, undo those actions or send a public reply. Polls display results only. Boosts credit the booster separately. A quoted post must pass its own checks. |
| Eddies and Respond | Eddies and nested replies belong to the local discussion. Respond creates an ASM post. Neither operation publishes to Mastodon. |
| Library and safety | Bookmarks, Amplify, ASM follows, hides, mutes, blocks and reports stay in ASM. A withdrawn bookmark can appear as unavailable. |
| Gusts | Eligible clips use the existing media and classification pipeline. Playback requires a current source and a safe verdict. |

The [identity contract](../../packages/protocols/src/mastodon.ts) uses the original actor and status URIs. Numeric IDs are strings scoped to the reading server. Two servers can both have a status numbered `42`. Copies of one original share a bookmark and a discussion, while unrelated originals keep separate keys. Existing Bluesky identifiers remain unchanged.

The server checks the viewer and current post before accepting an interaction. A private `external-state` event carries a revision. Signed-in web and Android clients refresh local feedback and up to 20 mounted posts at a time. Failed refreshes can retry the same revision. A disconnected client catches up after reconnecting.

## Find a public server or account

Select Mastodon in web or mobile search. The [query planner](../../apps/web/src/lib/protocols/mastodon-search-plan.ts) chooses a bounded public operation.

| Enter | What the reader requests |
| --- | --- |
| `@name@server.tld` | The server’s [WebFinger](https://docs.joinmastodon.org/spec/webfinger/) response for that address. The reader checks the subject, finds the ActivityPub self link and verifies the actor URI against a separate account lookup on the origin. |
| `server.tld` | Trending statuses on the requested server. Only eligible originals from that origin appear. |
| `#rust@server.tld` | Public local posts tagged `rust` on the named server. An unqualified hashtag uses the default discovery server. |
| A name | The default server’s public account directory, including up to two remote profiles independently checked at their origins. In the Posts filter, a single tag word requests that hashtag timeline. |

All-networks search forwards explicit full addresses and hashtags to Mastodon. Ordinary text in that mode matches the existing Mastodon inventory locally. Live lookups have a three-second deadline and retain matching inventory on timeout, an unsupported API, or an exhausted budget. No query is published on the background discovery channel.

Servers must offer the corresponding public Mastodon REST operations and canonical actor and status URIs. This integration supports Mastodon-compatible ActivityPub services. It does not implement an ActivityPub inbox or arbitrary actor formats. A server may require authentication for public search or timelines. Locked, moved, suspended, restricted, bot and group accounts are excluded, as are profiles without affirmative discovery and indexing permissions. Search also applies ASM blocks, visibility, feedback, media and promotion checks. New origins can serve supported media from their own host. The original discovery and conversation servers retain their pinned CDN hosts. Other CDN layouts and attachment paths are omitted or can make a media post ineligible.

## Link an account and act on Mastodon

In **Settings → Account → Mastodon**, enter the home server domain and authorize the application. This requires a verified ASM email. Web [registers an OAuth application](../../apps/web/src/lib/protocols/mastodon-oauth.ts) for that server and callback and caches its encrypted credentials in Redis for 90 days. The authorization code flow uses a short-lived launch ticket, a browser cookie, single-use state, an instance-specific callback URI and S256 PKCE. Native completion additionally requires the original app verifier, the ASM session and a single-use two-minute exchange code. The browser return never carries an access token.

Web verifies the authenticated account and saves an encrypted session in the existing PostgreSQL Accounts table. Its unique provider identity combines the home server and the immutable local account ID. Disconnect removes the local link and attempts upstream revocation. If the server is unavailable, revoke access from its own authorized apps page. Rotating the application encryption secret requires relinking accounts.

The [write service](../../apps/web/src/lib/protocols/mastodon-write.ts) checks the current public target and ASM restrictions, then resolves its URL through the linked server. The server’s local numeric ID is used only after the upstream URI matches. A public reply includes an idempotency key. Only Web sends the bearer token, exclusively to the linked server through a DNS-checked HTTPS connection with redirects disabled. Readers, the scheduler, ranking and media workers receive no credentials. Loading actions discloses the chosen post URL to the linked home server.

## How a post reaches the feed

1. **Request.** The [discovery route](../../apps/web/src/app/api/protocols/bluesky/discover/route.ts) keeps its historical Bluesky path. Level-zero requests need both `mixed=1` and `federated=1` to receive Mastodon. Adding `source=mastodon` selects just that source. Older clients keep their existing response format.
2. **Discovery.** Web reads current Redis inventory and signals demand. The [coordinator](../../apps/protocols/src/index.ts) keeps discovery active for three minutes after a watch. Video demand has its own window. A cold feed can return other sources while the background refresh runs.
3. **Public reads.** Four [discovery seeds](../../packages/protocols/src/mastodon.ts) bound background work. Interactive readers reconstruct each supported operation from validated fields, reject private or reserved addresses across all DNS answers and pin the connection to a checked IPv4 or IPv6 address with the original TLS server name. Redirects are disabled. The [reader pool](../../apps/protocols/src/reader/read-worker-pool.ts) routes bounded public operations through the scheduler and readers, with limited local fallback. Viewer interests and credentials stay out of public requests.
4. **Refresh.** Each [origin refresh](../../apps/protocols/src/discovery/mastodon-inventory.ts) samples trends, rotating trending tags and two public subject tags. A shared nine-minute rotation staggers subjects across origins independently of reader interests. Two origins also support anonymous incremental local timelines. The stream coordinator keeps public inventory warm before the first reader arrives. Trends, scheduled subjects, clips and revalidated carry-over take turns filling verification batches. The coordinator staggers one clip tag per seed per minute, with up to three returning clips given a separate turn. The coordinator checks public originals and account discovery permissions, then re-reads up to 40 candidates in two batches. Spare capacity can keep recent posts from earlier rotations for up to seven days from creation. Each refresh requires a fresh copy from the origin. A missing result drops out immediately. Each origin has a 60-second lease and a 90-second snapshot. Older readers can still use the first 24 posts. Updated readers also check the revision and withdrawal fences on up to 16 more posts stored alongside the media sources. An aborted owner can preserve a throttle pause while it holds the lease. It cannot publish the cancelled result or change a successor's lease.
5. **Preparation.** [Prepared pages](../../apps/web/src/lib/protocols/prepared-discovery.ts) carry Mastodon references and revisions. [Continuation state](../../apps/web/src/lib/protocols/mastodon-candidates.ts) expires after 90 seconds and separates viewers, profiles, revisions, languages, source choices and safety settings. Web checks the revision of every saved reference against current inventory. A head can also admit new IDs that arrived after preparation. Prepared pages keep the first 72 references in the original field. Updated readers also recover up to 48 additional references and a separate fourth-origin extension. Each mixed response pairs the primary cursor with a unique window ID so concurrent tabs can resume different snapshots of the same prepared head. After the primary source ends, a paired nil UUID can continue unserved, revision-checked Mastodon references. Ranked pages space repeated sources when eligible alternatives exist. Latest remains chronological. Inventory and cursor reads have independent 200 ms limits. The reader isolates malformed rows inside bounded arrays and rejects malformed continuations. The shared reader sends the primary UUID separately so an older server can continue Bluesky delivery.
6. **Selection.** Web applies visibility, feedback, language, topic, promotion and media checks before [external ranking](../../apps/web/src/lib/protocols/recommendations.ts). The [promotion filter](../../packages/protocols/src/feed-promotion.ts) checks the destinations behind link labels such as “Details” when a stock announcement includes a price. It reads the normalized link without fetching the store page. Mentions and profile links alone leave the post eligible. A product or affiliate destination still counts even if its label resembles a mention. Eligible batches of 200–256 candidates with at most 32 tags each can use Rust workers. Workers receive numeric features. Web ranks locally outside those limits or if the returned order is late or invalid. The mixer preserves primary results and admits competitive supplements without a source quota.

### Gallery and clip safety

Inventory refreshes and direct reads retain verified attachment locations for up to 90 seconds. The media worker reads a complete set from one source, checks the revision, withdrawal and account restrictions, and repeats these checks before publication. Expired jobs release their queue claim without publishing a verdict. A new read can submit a fresh job.

Photos above the 192 KiB delivery limit get one smaller JPEG rendition before assessment. Web serves only verified bytes matching the assessed digest. A missing attachment or an oversized result keeps the gallery withheld.

## Why a network can look empty

Selecting Mastodon narrows the candidate pool. It keeps the active recommendation profile in effect. Latest requires a [direct match](../../packages/protocols/src/network-content-policy.ts) when interests are selected. On the first signed-in For You or Trending page, both external sources can also contribute matches to related topics learned for that profile. They share a limit of four related posts on a mixed page. Direct matches remain eligible during preparation even if the profile has learned related topics. Search can find a public post outside those interests.

- **Latest** orders by creation time. A mixed page holds older supplements for later page boundaries.
- **Trending** requires [at least ten upstream interactions](../../packages/protocols/src/trending.ts) before ranking. It uses age, engagement and observed growth where available.
- **Gusts** can also accept a Mastodon clip up to seven days old with at least one like or repost for a guest or a cold profile. Replies alone do not qualify for this exception. The exact revision still needs a safe verdict. Check `mastodon_clips` and the other funnel stages with `content=video`.
- **For You** uses profile interests, feedback and recent delivery history. Cold starts also require engagement.

The `asm.feed.mastodon.inventory` counter records bounded origin and read outcomes. To diagnose a gap, check the selected network and profile first. Compare the coordinator's `discovery.mastodon` accepted and failed counts with the `mastodon_candidates`, `mastodon_matched`, `mastodon_eligible` and `mastodon_delivered` stages of `asm.feed.discovery.candidates` by mode and page. The middle stages distinguish viewer and topic filtering from promotion and media checks. A delivered post only establishes inclusion in an API response. Confirm impressions separately in the client. Older Android builds discard the topic context for related Mastodon posts and may hide them even after a successful API response. Verify related impressions on a build that preserves the context. Direct matches remain compatible.

## Edits, withdrawals and media

[Resource reads](../../apps/protocols/src/discovery/mastodon-resource.ts) share a 36-read budget per origin per minute. Media checks stop at 28 to reserve capacity for interactive reads and reconciliation. Live searches have an additional 12-per-minute budget with a burst of four. Authorized Web calls have an independent 120-per-minute budget with a burst of 24. Three network or server failures within a minute pause the affected host and operation pool for 60 seconds. Throttling applies a separate pause using the server’s retry guidance. [Request sharing](../../apps/protocols/src/discovery/mastodon-reads.ts) keeps media and interactive requests separate. Concurrent image and attachment requests can share an in-flight public status read for the same URI and revision. Each response still checks its own viewer, hidden targets and current revision. The proxy does not retain the status after the read settles.

[Revision fences](../../apps/protocols/src/discovery/mastodon-fences.ts) prevent a late result from restoring withdrawn content. A missing batch entry is withheld pending confirmation. A confirmed deletion leaves a tombstone. ASM keeps the local reference and interactions without preserving the withdrawn body or attachments.

The [saved-reference sweep](../../apps/protocols/src/discovery/mastodon-saved.ts) checks up to 12 references per seed each minute even after the discovery watch expires. Each minute the coordinator also advances one origin through the ordered registry of saved references, checking an additional batch when that origin is outside the seeds. This is a rotating check. Larger backlogs, throttling and offline devices can delay reconciliation.

## Pause and resume

Set `ASM_MASTODON_READS=0` on web, media, the coordinator and every reader. Restart through the normal deployment workflow. This disables public reads, OAuth exchanges and upstream actions. Local unlink remains available. Confirm refreshes stop, allow existing snapshots to expire and check native and Bluesky delivery. Leave shared Redis data, PostgreSQL references, discussions, follows and bookmarks intact.

To resume, set the flag to `1` on the same services and redeploy. Open a supported feed, check each origin's refresh and verify a current post in the client before concluding that delivery has recovered.
