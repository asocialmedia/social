# Asocialmedia architecture

Start with the [system overview](overview.svg) for the application, background workers and notification paths. The [cloud topology](cloud-topology.svg) shows how data, web and compute services connect. Both diagrams use service roles and omit host identities and deployment settings.

![Asocialmedia services, storage and worker connections](overview.svg)

## Follow a request

| Guide or diagram | What to look for |
| --- | --- |
| [Media uploads](uploads.md) | How posts, Gusts and replies reach private storage and become playable |
| [Feed delivery](feed-delivery.svg) | How native, Bluesky and Mastodon posts reach the home timeline, including hydration retries, media checks, promotion assessment and visibility filtering |
| [External sources](external-sources.md) | How public reads, linked writes, feed pins, Starter Pack imports and label choices work on web and mobile |
| [Federated communities](lemmy.md) and [read path](federated-communities.svg) | How web and mobile cache and rank Lemmy directories, share public discussion links and preview comments while preserving ASM membership, moderation and Aura |
| [Mastodon](mastodon.md) | How WebFinger, live search, OAuth, local actions and withdrawals work across servers |
| [Recommendations](recommendation-system.svg) | How direct and related matches reach ranking and how Web checks the worker result |
| [Ordinary messages](encrypted-messages.svg) | Where key recovery and search indexing apply to existing history |
| [Private delivery](private-delivery.svg) | How devices enroll, members approve the switch and the relay handles new messages |

The [private delivery guide](private-delivery.md) explains which history remains recoverable and how account deletion works.

## Feed delivery and freshness

The shared web and mobile reader asks for direct matches first, then related subjects. Only unfocused profiles can broaden to the public feed. An eligible head can display while other sources load. The first video page can be prefetched into a scoped, single-use 30-second cache. Prefetch does not record a served impression. Changing profile, policy or source separates that state. A web preference save with no avoided topics can use the cached scope while enrichment runs after the response.

The new-post indicator retains a visible web head until the reader accepts an update. Stream hints are backed by a quiet-period probe after 30–35 seconds. A hint alone never increments the count. A reader can exhaust a finite set of eligible items. Home continues through remaining Mastodon references and RSS pages instead of replaying old posts.

## Media while scrolling

Web primes images, posters, avatars and the video player module up to 2,400 pixels ahead when the connection permits. Mobile keeps a bounded queue after the visible rows, with four concurrent requests and at most sixteen targets. Both paths use the same assets and eligibility checks as visible cards. Neither requires a lower resolution rendition. Mastodon routes expose server timing and the `asm.feed.stage.duration` histogram for image and attachment reads.

## Update the diagrams

Edit [the overview](overview.svg) and [core topology](cloud-topology.svg) directly. For the five request flows, edit [the renderer](source/render.mjs) or its [icons](source/icons.json). Run these commands from the repository root to regenerate and verify the SVG and Excalidraw files.

```sh
bun docs/architecture/source/render.mjs
bun docs/architecture/source/render.mjs --check
```

The second command checks for stale files without writing anything. The [Excalidraw copies](source/) are editable for design work. Transfer changes to the renderer before regenerating because it overwrites those copies.
