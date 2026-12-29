# Asocialmedia architecture

Start with the [system overview](overview.svg) for the application, background workers and notification paths. The [cloud topology](cloud-topology.svg) shows how data, web and compute services connect. Both diagrams use service roles and omit host identities and deployment settings.

![Asocialmedia services, storage and worker connections](overview.svg)

## Follow a request

| Guide or diagram | What to look for |
| --- | --- |
| [Media uploads](uploads.md) | How posts, Gusts and replies reach private storage and become playable |
| [Feed delivery](feed-delivery.svg) | How native, Bluesky, Mastodon and RSS posts reach the home timeline, including hydration retries, media checks, promotion assessment and visibility filtering |
| [External sources](external-sources.md) | How public reads, linked writes, feed pins, Starter Pack imports and label choices work on web and mobile |
| [Federated communities](lemmy.md) and [read path](federated-communities.svg) | How web and mobile cache and rank Lemmy directories, share public discussion links and preview comments while preserving ASM membership, moderation and Aura |
| [Mastodon](mastodon.md) | How WebFinger, live search, OAuth, local actions and withdrawals work across servers |
| [Recommendations](recommendation-system.svg) | How direct and related matches reach ranking and how Web checks the worker result |
| [Ordinary messages](encrypted-messages.svg) | Where key recovery and search indexing apply to existing history |
| [Private delivery](private-delivery.svg) | How devices enroll, members approve the switch and the relay handles new messages |

In ordinary DMs and Dens the sender sees a single check for a sent message, two checks for delivery and two accented checks for read. [Receipt tracking](private-delivery.md#ordinary-message-receipts) uses existing per-member positions, including on reopened conversations.

The [private delivery guide](private-delivery.md) explains which history remains recoverable and how account deletion works.

## Feed delivery and freshness

After a text edit commits, Web queues post analysis with the edit count in the job ID. This lets the media worker refresh semantic tags, explicit text checks and embeddings even when an older revision is still running. Changing only the reply policy skips analysis.

For responses, Web checks each thread root once per page and returns the viewer’s reply restriction without exposing the root’s content. Web and mobile combine this with the response author’s policy. Writes recheck both policies under lock. Changing community visibility immediately expires cached post, media and video previews.

Protocols samples matching public root posts for a fresh engagement read after five minutes. A smaller sample gets another read at twenty minutes. Both ages share at most five spare hydration slots per 25 seconds. Deletions cancel pending checks. These in-memory samples expire on a coordinator restart and ordinary ingestion resumes. Compare `revisit_early` and `revisit_late` in `asm.protocols.candidates` with hydrated and author-approved counts.

The [Mastodon sampler](mastodon.md) detects local timeline availability, learns which tags yield distinct eligible authors, keeps at most two sampling reads in flight per origin and verifies the resulting authors in batches. Compare sampling requests, authors, clips and carried candidates with checked rows in `discovery.mastodon.stages`.

### Public retrieval and feed updates

The [public topic index](../../packages/protocols/src/semantic-index.ts) derives relationships from co-occurring tags. Standalone hashtags can supply missing evidence while links, handles and embedded fragments are ignored. It discounts common tags and requires at least three independent authors or publishers. Protocols exports bounded public associations to Redis. Web refreshes its local indexes from those associations, verified Mastodon posts and current publisher editions. The sampler uses public activity before viewer matching. Web scores recent editorial tags by recency and independent publisher support. Protocols gives these subjects recurring turns only when the public stream or a local origin corroborates them. Empty or stale signals fall back to local and public stream rotation. A profile never supplies a tag to the Mastodon scheduler.

Web embeds reviewed Mastodon posts and recent RSS headlines in the background using the [local MiniLM worker](../../apps/web/src/lib/protocols/semantic-worker.ts). The image pins the model revision and checksums. Each refresh encodes missing text in small CPU batches and retains vectors under content hashes. [Related retrieval](../../apps/web/src/lib/protocols/semantic-retrieval.ts) compares a supported public interest with the distribution of scores for the current source. Web checks the current revision or headline before admitting a related candidate. This affects For You and Mixed. Latest retains chronological matching and Trending requires independent engagement evidence. Set `ASM_SEMANTIC_READS=0` on Web and restart to disable vector retrieval. Missing or expired vectors leave the ordinary feed available.

A reader can set exploration separately on each recommendation profile. Focused skips adjacent topic suggestions. Adaptive, the default, adjusts how many related posts can enter a ranked head using positive and negative signals. Broader allows more suggestions under the same eligibility rules. Two public labels can also become neighbors when each is a high-similarity outlier for the other in a current snapshot. Web reads these terms from local inventory only. A Mixed RSS story needs a matching headline vector to enter through that path. Prepared heads recheck related candidates against the current evidence on read.

Mixed Home news discounts each successive eligible article from a publisher by the square root of its position within that outlet. A second pass limits how far publisher diversity can lift articles that are much older than the freshest eligible story. Latest, Trending and the standalone World directory retain their own ordering.

Check `discovery.supply`, `feed.mastodon.review` and `world.inventory` for up to 20 public topic ranks sampled across the observed range of author support. Each sample counts authors, inventory, ready items and recent supply at that stage. Ranks can change between refreshes. These samples do not measure individual reader satisfaction. Compare `discovery.semantic` document and anchor counts with `feed.discovery.coverage` for final delivery. The ranking pass samples trend observations across protocols and discounts weak endorsement evidence relative to audience size. RSS refresh intervals track publication gaps within the publisher's cache and retry limits.

Prepared ranked heads retain a bounded set of recently accepted ID hashes for three minutes. Under the same Redis lease, a new eligible member can wake that reader over SSE. Reordering alone sends no hint. The browser still probes the live page and counts unseen items after policy checks.

The shared web and mobile reader asks for direct matches first, then related subjects. Only unfocused profiles can broaden to the public feed. An eligible head can display while other sources load. The first video page can be prefetched into a scoped, single-use 30-second cache. Prefetch does not record a served impression. The stream coordinator samples short clips before a video watch arrives. Guest and cold Gusts can admit a reviewed Mastodon clip from the last week with a like or repost. The [Mastodon guide](mastodon.md) details the local endorsement, recency and focused profile rules. Ranked discovery discounts long hashtag lists with little original commentary. Changing profile, policy or source separates that state. A web preference save with no avoided topics can use the cached scope while enrichment runs after the response.

Readers who enable advisory labels can reuse stricter public inventory. The flow is one-way. Each advisory policy keeps a separate Redis inventory and cursor namespace, receives withdrawals and can refill from its own upstream reader. Web reapplies the viewer’s label settings. A previous release’s cursor can still return to the original source. No advisory result is written into the public inventory.

The new-post indicator retains a visible web head until the reader accepts an update. Visible web tabs probe after 12–15 quiet seconds on Latest and 20–23 on ranked feeds. The coordinator reserves one of two due reads for an active all-content watch while always serving the oldest due watch. Usable partial results stay on cadence. Empty partial results back off and upstream throttles still apply. A hint alone never increments the count. A reader can exhaust a finite set of eligible items. Home continues through remaining Mastodon references and RSS pages instead of replaying old posts.

Before choosing a ranked page, Protocols discounts dense hashtag lists and gives a smaller penalty when a post has a substantial caption. Personalized continuations and Trending apply a soft cost to recently served authors. The two-per-author preference yields to sparse supply. Trending keeps the leading 17 candidates and can promote up to three distinct recent authors into a busy first page. Each post must pass the trend gate, be at most an hour old, have two likes or reposts combined and score at least half as high as the ordinary twentieth candidate. Latest keeps its time order across pages. When more than 50 eligible items overlap, the next request finishes the saved Bluesky and Mastodon rows before fetching another primary page. Check `primary_deferred` in the discovery funnel. Once a page has been served, a newer Mastodon post awaiting approval can appear on a later refresh. It cannot join the older continuation when its verdict arrives. Ranked modes can reconsider unserved candidates on the next page.

## Publishers and trending

World edition 2 adds Anime Corner and Anime Trending. Web and mobile send the edition with browse, Home, live and bookmark requests. Older clients receive the original publisher set. Cursors are scoped to the edition. The two new publishers use the same promotion and content checks as existing publishers.

A process keeps the ranking order for up to 60 seconds per unchanged edition, viewer, profile revision, sort, filters and outlet preferences. Mixed, Latest and Oldest reuse keys from a 30-minute cursor window. Responses recheck current votes, visibility and safety. A replica still restoring publishers waits up to 300 ms for a continuation or a missing story key. If the inventory remains incomplete it returns a retryable 503 instead of reporting a withdrawal or ending the cursor. Trending rechecks current promotion decisions for corroborating articles on every page. On HTTP 410 the shared World reader rebuilds the first page and retries the original cursor once if the order ID still matches. A replacement first page, including a single page with no cursor, requires a refresh. Web and mobile keep the existing pages intact until then. Search and Trending continue to rank live. The client warms the exact browse query on navigation intent, waits for saved preferences, stages newly available stories and reserves thumbnail space. Check `world-access`, `world-inventory-context` and `world-page` in Server-Timing alongside `asm.world.directory.orders` in OpenObserve.

Web starts a World refresh at startup and every minute when active feed preparation is enabled. The stream heartbeat shares the same in-flight guard. Each of the 34 main feeds and its sections has an independent lease, conditional headers and failure backoff. Main editions wait at least three minutes, sections ten minutes and Lobsters two hours. Longer publisher cache directives and throttling still apply. Cold requests give shared snapshots 300 ms, then allow up to 1.2 seconds for the first issue when none is available. Late publishers join later reads.

The 1,500-story publisher pool keeps up to four current leads per edition, including sections for culture, manga, animation, space, entertainment and technology. Home indexes editorial labels such as “Anime News” under both the label and its subject. For explicitly selected interests, an incidental negative weight lowers the score while deliberate exclusions remain in force. Home filters muted outlets before sampling and reserves a matching lead per outlet. Web and mobile carry the device’s outlet choices into Home. Mixed applies a 1.5 multiplier for pinned publishers. Mixed and Trending normally insert an eligible article after three complete threads and then every four threads. After two consecutive Bluesky threads both clients can show an eligible story earlier. Duplicate links, muted outlets and blocked topics remain excluded. Policy, language, negative feedback, topic relevance and final ranking decide whether that lead appears. Latest remains chronological. World Trending uses independent opens, Hacker News activity or corroborated recent coverage. The [coverage scorer](../../apps/web/src/lib/world/coverage.ts) deduplicates articles and headlines, compares the most recent twelve hours against the preceding 36, rewards independent publishers and uses publisher tags or literal headline terms. Each outlet usually contributes one example per topic. With six distinct headlines in the last twelve hours, up to three updates per outlet can qualify at least three hours apart with diminishing weight. Single-publisher topics need three distinct articles and at least two in the recent interval. Publisher view counters alone cannot qualify a story.

Web and mobile fetch the native sidebar independently from `part=network`. Legacy `part=bluesky` readers retain their old contract. The [network topic engine](../../apps/web/src/lib/recommendations/network-trends.ts) reads validated Mastodon inventory and recent RSS editions without sending profile-specific queries to publishers. Mastodon evidence must match the reader’s content languages before grouping. A Mastodon topic needs two authors or one post with ten interactions. On a focused profile, each proposed Mastodon label must independently match an interest, a scoped alias or an allowed related topic. A post that discusses anime and gardening can support the anime topic without making gardening eligible. Each related tag needs the same evidence. RSS and Mastodon link to supporting items. Each source gets a lead when it has evidence. Web reassigns shared labels to sources with fewer alternatives when possible. If two sources have only the same label, each keeps its own attributed link. Later rounds skip repeated labels. Web fits the first three network topics alongside four local rows. The collapsed mobile list expands to six rows when all three network sources contribute. RSS scoring yields between batches and stops scoring an outlet after twelve qualifying stories. Web applies viewer policy before rendering. The Rust scheduler continues to receive numeric ranking features only.

Check `world.inventory`, `world.publisher.failure`, `world.refresh.failed`, `feed.topics.coverage`, `feed.discovery.coverage`, `world.home.coverage` and the `asm.world.home.publishers` histogram in OpenObserve. A publisher returning a full HTML page with HTTP 200 reports stage `html` and retains the last valid issue. Compare publisher counts, eligible candidates, delivered source counts and impressions separately. Empty results can indicate unavailable or excluded content. A healthy worker alone does not prove coverage.

See [feed and upload checks](feed-and-upload-checks.md) for the production test procedure and observed source counts.

## Native post views

Signed-in Home, community and Gust cards report visible native posts to the [view batch endpoint](../../apps/web/src/app/api/views/batch/route.ts). Web observes the article while the tab is visible. A per-account queue retains up to 500 observations for 15 minutes in tab storage, falling back to memory when storage is unavailable. The queue sends up to 100 at a time, attempts delivery on page hide and retries temporary failures with backoff. A reload resumes pending work when a tracker mounts. Mobile waits for screen focus and required community age confirmation. Mobile holds up to 500 observations in memory for 15 minutes and backs off failed requests for up to a minute. Mobile drops guest observations and clears pending views on account changes. Batches identify the expected viewer so an account switch cannot attribute buffered views to the next account. Clients apply confirmed counts to visible cards and caches.

The author cannot increment their own count. A signed-in reader can add one view per post per 24 hours. A view can count for display without qualifying for an Aura milestone. Check `post.views.batch` totals in OpenObserve for qualified, display-only, self, duplicate and unavailable outcomes. The event records latency and actual increments separately because an existing view can qualify for Aura later. Check `post.views.deferred` for session and rate-limit failures and `post.views.failed` for request errors. These events omit post and account IDs. PostgreSQL locks the post and persists the reader claim and counter in one transaction. The [Rust policy](../../crates/view-policy/src/lib.rs) runs locally as WebAssembly. A load failure emits `post.views.policy.fallback` and uses the equivalent TypeScript policy. Verify the embedded module with `bash crates/view-policy/build-wasm.sh --check`.

## Media while scrolling

Web primes images, posters, avatars and the video player module up to 2,400 pixels ahead when the connection permits. Mobile keeps a bounded queue after the visible rows, with four concurrent requests and at most sixteen targets. Both paths use the same assets and eligibility checks as visible cards. Neither requires a lower resolution rendition. Mastodon routes expose server timing and the `asm.feed.stage.duration` histogram for image and attachment reads.

Progressive playback uses extensionless H.264 and AV1 URLs with shared caching disabled so byte ranges reach the media route. A two-byte request should return HTTP 206 and exactly two bytes. Check `asm.media.progressive.requests` alongside client playback errors. Web retries compatible H.264 and then the playable original when a derivative fails. A valid poster stays visible while playback recovers. Caption failures leave healthy playback alone. The [upload guide](uploads.md) covers direct transfer, local Eddie previews and comment receipt recovery.

## Comment delivery

Web and mobile bind pending image and GIF replies to the initiating account. A submission UUID lets the author reconcile the correct reply even when several drafts reuse an upload. The server checks the current viewer before accepting a queued upload or publication. A Redis notification prompts the stream handler to load the comment for the subscriber and check access again. The attachment routes also verify the reader’s current access to the comment. See [Eddie previews and delivery](uploads.md#eddie-previews-and-delivery).

## Checking feed cache pressure

Compare successive INFO samples over the same interval for each role. Use the differences in keyspace hits, misses and evicted keys alongside memory, rejected connections and latency. A full disposable cache is expected to evict. Queue and state eviction require separate investigation. Avoid clearing the shared cache to benchmark an individual viewer.

The coordinator compresses large public Bluesky response envelopes with gzip level one only when the encoded representation saves at least 15 percent. The decoder accepts legacy JSON and limits expansion to 512 KiB. Invalid values follow the ordinary miss path. The existing Redis expiry, target invalidation and in-flight request sharing remain in effect. Media pointers and bytes can be evicted independently. A dangling pointer triggers a budgeted refetch, a digest check and the usual safety decision.

## Update the diagrams

Edit [the overview](overview.svg) and [core topology](cloud-topology.svg) directly. For the five request flows, edit [the renderer](source/render.mjs) or its [icons](source/icons.json). Run these commands from the repository root to regenerate and verify the SVG and Excalidraw files.

```sh
bun docs/architecture/source/render.mjs
bun docs/architecture/source/render.mjs --check
```

The second command checks for stale files without writing anything. The [Excalidraw copies](source/) are editable for design work. Transfer changes to the renderer before regenerating because it overwrites those copies.

## Community history and creation

The in-memory native visit trail holds up to twelve post IDs and visit times per active reader. When the history panel becomes visible, [the preview route](../../apps/web/src/app/api/posts/history/communities/route.ts) checks the signed-in reader, current membership, visibility and content restrictions before returning short labels. Clients discard mismatched responses and omit native previews while offline. Mature communities are excluded. Lemmy history stays within the current directory and source selection.

Every active account can own its first community without Aura or standing. Communities two through ten require 4,000, 8,000, 12,000, 16,000, 20,000, 24,000, 28,000, 32,000 and 40,000 standing. The [quota and creation transaction](../../packages/db/src/communities/service.ts) use the same ownership tiers. Web and mobile display the server decision. The write checks ownership again under the account lock.

[Standing](../../packages/db/src/aura/standing.ts) uses the same rules for a single account and a batch. It counts positive contributions and up to 1,000 points from reach milestones. Community joining and founding bonuses raise Aura without funding additional slots. Founding does not spend Aura.

## Community access and post controls

Web and native use the same [settings API](../../apps/web/src/app/api/communities/%5Bslug%5D/settings/route.ts). Active community staff can change the profile, rules and invitations. Only owners change access and mature content settings. Public communities admit members immediately. Restricted communities keep posts public and review requests. Private communities gate reads on membership. Invite-only communities are private and consume a named, unexpired invitation when the account joins. Invitations expire after seven days. Staff share the community address with the recipient.

The [channel list](../../packages/db/src/communities/chat.ts) checks read access before looking up unread messages for a signed-in viewer. One query checks all readable channels against that viewer’s read positions. It skips deleted messages, the viewer’s own messages and senders blocked in either direction. Listing a channel leaves its read position unchanged.

Native posts carry the edit time, revision count and reply policy through feed and detail reads. The [author endpoint](../../apps/web/src/app/api/posts/%5BpostId%5D/controls/route.ts) checks ownership and the revision before changing text. Authors can edit five times in the first 24 hours and change reply permissions independently. New Eddies and response posts [check the target and thread root](../../apps/web/src/lib/moderation/post-enforcement.ts) against current moderation, reply and follow state. Closing replies preserves existing discussions.
