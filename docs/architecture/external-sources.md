# External sources on web and mobile

Web authenticates the viewer, checks visibility, and owns linked-account operations. The Protocols coordinator and its existing workers handle public Bluesky and Mastodon reads. The coordinator also handles [public Lemmy community reads](lemmy.md) directly. Hacker News runs through the existing aggregator. The Rust ranking workers still receive numeric inputs. They do not need account credentials or new endpoints.

Web keeps a short-lived Redis index of strong public caption matches. An index entry can nominate a post for ranked discovery. Only a current source revision that passes the ordinary moderation and viewer checks can be displayed. [Feed delivery and freshness](README.md#public-retrieval-and-feed-updates) covers publication, expiry and fallback.

## Coordinator handoff

Keep one steady coordinator and allow room for one temporary replica. Set the coordinator's Swarm update order to `start-first` with parallelism one, rollback on failure and a 45-second monitor. A replacement can serve public inventory once storage is ready, even while the previous replica holds the ingestion lease. The draining replica stops accepting work and releases ownership. Shared Redis cursors and leases let a new leader resume ingestion.

Check storage readiness, lease ownership and successful nonempty reads during the handoff. An empty response can still carry HTTP 200. A single-instance stop-first update leaves Web without its coordinator until the replacement passes health checks. These settings apply only to Protocols.

## Where each action goes

| Action | Destination and visibility |
| --- | --- |
| Pin a Bluesky feed | Open Bluesky feeds from the Home feed menu and choose **Add → Custom feed**, then paste a generator AT URI or a bsky.app feed link. Preview the public posts and choose **Pin feed**. Up to ten pins sync in the viewer's network preferences. Opening a pin reads a public generator in its own order. Home ranking stays independent. |
| Import a Starter Pack | Paste the pack link or AT URI on the same screen. Select the eligible accounts you want to follow and choose **Follow in ASM**. Each batch rechecks membership and accounts against the current pack. Existing follows, blocks and the shared 100-account limit still apply. Temporary verification failures stay selected on web and mobile. A retry keeps successful follows and skips duplicates. |
| Change Bluesky labels | In Network moderation choose **Hide**, **Warn** or **Show** for advisory categories or a particular labeler DID. This changes how ASM handles labels supplied by AppView. It does not change the user's subscriptions on Bluesky. |
| Also post to Bluesky | With a linked account that can create posts, type a standalone Fleet and enable the switch for that draft. Both clients preview the same thread. Page through individual posts to check the split and character count. Collapse the preview to continue editing. The text is public on Bluesky. Attachments stay in ASM. Responses, Gusts, community posts and story shares have no cross-post option. |
| Watch a Bluesky video | Tap the clip to play or pause inline. On mobile the expand button opens the gallery. An unavailable poster leaves playback enabled. |
| Browse federated communities | Select All or Lemmy in Communities. Read the original server handle and subscriber count on each card. Only ASM cards offer membership and Aura. See [the read path](federated-communities.svg). |
| Act on Mastodon | Link the home server in Account settings. Open the Mastodon actions on a post to favorite, boost, follow or reply publicly. See [Mastodon](mastodon.md) for local actions, live search syntax and server restrictions. |

## Public reads and visibility

The [adapter contract](../../packages/protocols/README.md) describes discovery, lookup, cards and optional capabilities. A missing item is different from an unavailable provider. A successful lookup that omits a target prevents new interactions from reviving an old snapshot. During an outage Web can check a retained Bluesky snapshot against current preferences or look up the thread. Mastodon requires a current public status. Downloads recheck the target and attachment at the proxy.

A Bluesky batch lookup can succeed with an empty list. A 404 from the batch or visibility endpoint instead signals an unavailable read. The coordinator can try another worker within the same deadline. Background jobs defer through the bounded hydration queue and keep the original timestamp for invalidation checks. Posts stay out of recommendations until their authors pass the visibility checks. A typed missing profile or thread remains a definitive result.

Redis leases use an owner token so a delayed replica cannot overwrite a newer publication. Public reads can share validated records. Each viewer's blocks, feedback, local interactions and visibility decisions stay outside shared results. Redis rate limits apply at the gateway and upstream boundaries. A Mastodon host in cooldown does not block unrelated hosts.

Web and mobile show ASM’s **AI Generated** badge for explicit generation labels, boolean generation metadata and specific tags such as `#AIGenerated`, `#AIArt` and `#MadeWithAI`. The badge identifies the network and distinguishes a tag from a label. Generic `#AI` discussion, profile labels, image descriptions and quoted posts do not mark the parent post. These signals describe the post and do not authenticate media provenance.

Guests and new accounts get conservative Bluesky visibility. Opting into advisory content selects separate read caches and cursors. Web applies the viewer's settings to posts, people search, followed profiles and embedded quotes. The strictest applicable decision wins across labels. Warnings require a reveal before displaying the affected card. Surfaces that cannot show a warning omit or conceal the content. Advisory preferences cannot lift access restrictions, safety blocks or the separate explicit-content policy.

## Linked writes and partial failure

Web keeps encrypted account sessions in the existing Accounts table. The browser and native app exchange authorization state with Web. Public read workers receive neither bearer tokens nor app secrets. Mastodon registration and pending authorization use expiring encrypted Redis entries. Web only sends an account's token to its home server, and verifies the original actor or status URI against the server's local ID before writing.

Web saves the ASM post before publishing a Bluesky thread. It verifies the selected DID against the signed-in viewer and the current grant. Each part fits 300 graphemes and 3,000 UTF-8 bytes. Threads are capped at ten parts to bound outbound work. Every reply references both the first record and the preceding one. Stable record keys let Web check a lost response against the expected text and references. A failed or uncertain delivery leaves the ASM post intact. Check Bluesky for a partial thread before publishing again. Deleting the ASM post does not retract a remote copy.

## Rollout and verification

Update public readers first, then the coordinator and media worker, followed by Web and native clients. The new public operations require updated reader allowlists. No database migration, new deployment or DNS entry is required. Keep the public Web origin and the existing OAuth encryption secret stable across replicas. A server can refuse anonymous search, public timelines or app registration. Local matches remain available when live search fails.

Verify guest and signed-in reads independently. Test label changes on the same feed and confirm a new viewer cannot reuse a reveal. Check that pack imports only affect ASM follows, that switching linked accounts invalidates the selected cross-post destination and that disconnecting a Mastodon account disables remote writes. Use dedicated test accounts for external write checks.
