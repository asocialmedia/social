# Mastodon in the shared feed

**All networks** includes asocialmedia, Bluesky and Mastodon by default on web and supported Android builds. Readers can select each network separately. Bluesky remains the primary external source. A page can contain zero Mastodon posts even when the public servers are healthy.

See [feed delivery](feed-delivery.svg) for ingestion and [recommendations](recommendation-system.svg) for ranking and fallback.

## What a reader can do

| Surface | Behavior |
| --- | --- |
| Home and Explore | Shared cards display the Mastodon mark and full `@name@instance` address. The card opens detail and the author opens an in-app profile. **Open original** goes to the public server. |
| Search and Following | [Search](../../apps/web/src/lib/protocols/mastodon-search.ts) matches eligible inventory locally. The query stays in ASM. Following includes authors the reader explicitly followed in ASM. |
| Detail and profile | Public replies, poll results and upstream likes are read-only. Boosts credit the booster separately. A quoted post must pass its own checks. |
| Eddies and Respond | Eddies and nested replies belong to the local discussion. Respond creates an ASM post. Neither operation publishes to Mastodon. |
| Library and safety | Bookmarks, Amplify, follows, hides, mutes, blocks and reports stay in ASM. A withdrawn bookmark can appear as unavailable. |
| Gusts | Eligible clips use the existing media and classification pipeline. Playback requires a current source and a safe verdict. |

The [identity contract](../../packages/protocols/src/mastodon.ts) uses the original actor and status URIs. Numeric IDs are strings scoped to the reading server. Two servers can both have a status numbered `42`. Copies of one original share a bookmark and a discussion, while unrelated originals keep separate keys. Existing Bluesky identifiers remain unchanged.

The server checks the viewer and current post before accepting an interaction. A private `external-state` event carries a revision. Signed-in web and Android clients refresh local feedback and up to 20 mounted posts at a time. Failed refreshes can retry the same revision. A disconnected client catches up after reconnecting.

## How a post reaches the feed

1. **Request.** The [discovery route](../../apps/web/src/app/api/protocols/bluesky/discover/route.ts) keeps its historical Bluesky path. Level-zero requests need both `mixed=1` and `federated=1` to receive Mastodon. Adding `source=mastodon` selects just that source. Older clients keep their existing response format.
2. **Discovery.** Web reads current Redis inventory and signals demand. The [coordinator](../../apps/protocols/src/index.ts) keeps discovery active for three minutes after a watch. Video demand has its own window. A cold feed can return other sources while the background refresh runs.
3. **Public reads.** The [allowlist](../../packages/protocols/src/mastodon.ts) separates three discovery origins from an additional conversation origin. The [reader pool](../../apps/protocols/src/reader/read-worker-pool.ts) routes bounded public operations through the scheduler and readers, with limited local fallback. Viewer interests and credentials stay out of public requests.
4. **Refresh.** Each [origin refresh](../../apps/protocols/src/discovery/mastodon-inventory.ts) samples trends, rotating trending tags and two public subject tags. A shared nine-minute rotation staggers subjects across origins independently of reader interests. One origin also supports an anonymous incremental local timeline. The coordinator checks public originals and account discovery permissions, then re-reads up to 40 candidates in two batches. Spare capacity can keep recent posts from earlier rotations for up to seven days from creation. Each refresh requires a fresh copy from the origin. A missing result drops out immediately. Each origin has a 60-second lease and a 90-second snapshot. Older readers can still use the first 24 posts. Updated readers also check the revision and withdrawal fences on up to 16 more posts stored alongside the media sources. An aborted owner can preserve a throttle pause while it holds the lease. It cannot publish the cancelled result or change a successor's lease.
5. **Preparation.** [Prepared pages](../../apps/web/src/lib/protocols/prepared-discovery.ts) carry Mastodon references and revisions. [Continuation state](../../apps/web/src/lib/protocols/mastodon-candidates.ts) expires after 90 seconds and separates viewers, profiles, revisions, languages, source choices and safety settings. Web checks the revision of every saved reference against current inventory. A head can also admit new IDs that arrived after preparation. Prepared pages keep the first 72 references in the original field. Updated readers also recover up to 48 additional references. Each mixed response pairs the primary cursor with a unique window ID so concurrent tabs can resume different snapshots of the same prepared head. The shared reader sends the primary UUID separately so an older server can continue Bluesky delivery.
6. **Selection.** Web applies visibility, feedback, language, topic, promotion and media checks before [external ranking](../../apps/web/src/lib/protocols/recommendations.ts). The [promotion filter](../../packages/protocols/src/feed-promotion.ts) checks the destinations behind link labels such as “Details” when a stock announcement includes a price. It reads the normalized link without fetching the store page. Mentions and profile links alone leave the post eligible. A product or affiliate destination still counts even if its label resembles a mention. Eligible batches of 200–256 candidates with at most 32 tags each can use Rust workers. Workers receive numeric features. Web ranks locally outside those limits or if the returned order is late or invalid. The mixer preserves primary results and admits competitive supplements without a source quota.

## Why a network can look empty

Selecting Mastodon narrows the candidate pool. It keeps the active recommendation profile in effect. Latest requires a [direct match](../../packages/protocols/src/network-content-policy.ts) when interests are selected. On the first signed-in For You or Trending page, both external sources can also contribute matches to related topics learned for that profile. They share a limit of four related posts on a mixed page. Direct matches remain eligible during preparation even if the profile has learned related topics. Search can find a public post outside those interests.

- **Latest** orders by creation time. A mixed page holds older supplements for later page boundaries.
- **Trending** requires [at least ten upstream interactions](../../packages/protocols/src/trending.ts) before ranking. It uses age, engagement and observed growth where available.
- **For You** uses profile interests, feedback and recent delivery history. Cold starts also require engagement.

To diagnose a gap, check the selected network and profile first. Compare the coordinator's `discovery.mastodon` accepted and failed counts with the `mastodon_candidates`, `mastodon_matched`, `mastodon_eligible` and `mastodon_delivered` stages of `asm.feed.discovery.candidates` by mode and page. The middle stages distinguish viewer and topic filtering from promotion and media checks. A delivered post only establishes inclusion in an API response. Confirm impressions separately in the client. Older Android builds discard the topic context for related Mastodon posts and may hide them even after a successful API response. Verify related impressions on a build that preserves the context. Direct matches remain compatible.

## Edits, withdrawals and media

[Resource reads](../../apps/protocols/src/discovery/mastodon-resource.ts) share a 36-read budget per origin per minute. Media checks stop at 28 to reserve capacity for interactive reads and reconciliation. [Request sharing](../../apps/protocols/src/discovery/mastodon-reads.ts) keeps media and interactive requests separate. Cached bytes still require a current visibility and revision check.

[Revision fences](../../apps/protocols/src/discovery/mastodon-fences.ts) prevent a late result from restoring withdrawn content. A missing batch entry is withheld pending confirmation. A confirmed deletion leaves a tombstone. ASM keeps the local reference and interactions without preserving the withdrawn body or attachments.

The [saved-reference sweep](../../apps/protocols/src/discovery/mastodon-saved.ts) checks up to 12 references per origin each minute even after the discovery watch expires. This is a rotating check. Larger backlogs, throttling and offline devices can delay reconciliation.

## Pause and resume

Set `ASM_MASTODON_READS=0` on web, media, the coordinator and every reader. Restart through the normal deployment workflow. Confirm refreshes stop, allow existing snapshots to expire and check native and Bluesky delivery. Leave shared Redis data, PostgreSQL references, discussions, follows and bookmarks intact.

To resume, set the flag to `1` on the same services and redeploy. Open a supported feed, check each origin's refresh and verify a current post in the client before concluding that delivery has recovered.
