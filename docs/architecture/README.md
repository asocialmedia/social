# Asocialmedia architecture

Start with the [system overview](overview.svg) for the application, background workers and notification paths. The [cloud topology](cloud-topology.svg) shows how data, web and compute services connect. Both diagrams use service roles and omit host identities and deployment settings.

![Asocialmedia services, storage and worker connections](overview.svg)

## Follow a request

| Guide or diagram | What to look for |
| --- | --- |
| [Media uploads](uploads.md) | How posts, Gusts and replies reach private storage and become playable |
| [Feed delivery](feed-delivery.svg) | How native, Bluesky and Mastodon posts reach the home timeline, including hydration retries, media checks, promotion assessment and visibility filtering |
| [External sources](external-sources.md) | How public reads, linked writes, feed pins, Starter Pack imports and label choices work on web and mobile |
| [Federated communities](lemmy.md) and [read path](federated-communities.svg) | How web and mobile rank Lemmy discovery sections, deduplicate posts across pages and preview comments while preserving ASM membership, moderation and Aura |
| [Mastodon](mastodon.md) | How WebFinger, live search, OAuth, local actions and withdrawals work across servers |
| [Recommendations](recommendation-system.svg) | How direct and related matches reach ranking and how Web checks the worker result |
| [Ordinary messages](encrypted-messages.svg) | Where key recovery and search indexing apply to existing history |
| [Private delivery](private-delivery.svg) | How devices enroll, members approve the switch and the relay handles new messages |

The [private delivery guide](private-delivery.md) explains which history remains recoverable and how account deletion works.

## Media while scrolling

Web primes images, posters, avatars and the video player module up to 2,400 pixels ahead when the connection permits. Mobile keeps a bounded queue after the visible rows, with four concurrent requests and at most sixteen targets. Both paths use the same assets and eligibility checks as visible cards. Neither requires a lower resolution rendition. Mastodon routes expose server timing and the `asm.feed.stage.duration` histogram for image and attachment reads.

## Update the diagrams

Edit [the overview](overview.svg) and [core topology](cloud-topology.svg) directly. For the five request flows, edit [the renderer](source/render.mjs) or its [icons](source/icons.json). Run these commands from the repository root to regenerate and verify the SVG and Excalidraw files.

```sh
bun docs/architecture/source/render.mjs
bun docs/architecture/source/render.mjs --check
```

The second command checks for stale files without writing anything. The [Excalidraw copies](source/) are editable for design work. Transfer changes to the renderer before regenerating because it overwrites those copies.
