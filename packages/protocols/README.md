# Source adapters

[SourceAdapter](src/source-adapter.ts) is the shared boundary for public sources. Import the contract and `defineSourceAdapter` from `@asm/protocols/contracts`. The factory derives capabilities from the operations that the implementation supplies. A write capability describes a supported operation. Authorization still requires a signed-in user, a linked account and the provider's permission.

| Source | Adapter | Public operations | Authenticated operations |
| --- | --- | --- | --- |
| Bluesky | [Web](../../apps/web/src/lib/protocols/source-adapters.ts) | Discover, look up posts, read threads, resolve downloads | Start OAuth and publish linked interactions |
| Mastodon | [Web](../../apps/web/src/lib/protocols/source-adapters.ts) | Read discovery inventory, look up a public status, read threads, resolve revision-bound attachments | Start OAuth and perform explicit actions on the linked instance |
| Lemmy | [Web](../../apps/web/src/lib/protocols/lemmy-source.ts) and [Protocols](../../apps/protocols/src/discovery/lemmy-resource.ts) | List public communities, read sorted posts and discussions, resolve guarded images | None |
| Hacker News | [Aggregator](../aggregator/hackernews/source.ts) | Discover top stories and look up a story by numeric ID | None |

## Adding a source

1. Define a query type, the validated source record and its card representation. Implement `discover`, `lookup` and `card`. Discovery returns `items` and a nullable cursor. Keep provider-specific metadata on the result where needed. Treat unavailable records as null and raise failures when the provider could not be checked.
2. Add `thread`, `mediaProxy`, `oauth` or `write` only when supported. Resolve proxy paths from the record and index. A download endpoint must check the viewer, attachment identity and safety again. Keep OAuth secrets and write implementations in server modules. Pass the authenticated user ID separately from any client payload.
3. Reuse the shared card converter on web and native. Home sources use `ExternalPost`. Lemmy uses separate [community contracts](src/lemmy.ts) and never enters Home. Hacker News uses `hackerNewsCard` to convert both Firebase and native records to World cards. The World RSS feed remains an independent publisher feed.
4. Use `BoundedReadQueue`, `SharedReadCache`, `createRedisReadStore` and `consumeSourceBudget` from `@asm/protocols/discovery` where appropriate. Scope keys by source, operation and any policy settings that affect results. Keep credentials and viewer engagement out of shared results. The Redis budget takes a per-minute rate and an allowed burst. It returns zero for an admitted request or a retry delay in seconds.

## Refresh and failure behavior

The Hacker News worker and web gateway share Redis leases for the index and individual stories. An owner can publish or release only its own lease. A forced refresh leaves the prior value readable during the fetch. The worker publishes a new index after at least one story from the first page succeeds. Earlier values expire after one hour. A replica can hold a local copy for up to five seconds. The previous cache keys expire naturally. The web gateway still serves the original Hacker News API response format.

Use `readWithSignal` to cancel upstream I/O on the shared work deadline. A disconnected caller stops waiting without cancelling other readers. Redis failure can fall back to bounded local reads, but any required budget must still succeed. Public search cache leases do not replace the social inventory's deletion fences, revision checks or per-viewer media and visibility policies.

A successful social lookup that omits a post cannot create a new interaction from an old snapshot. A Bluesky provider outage can use a validated retained record after checking current label and explicit-content preferences, or request the thread when no snapshot is available. Mastodon interactions require a fresh status.
