# Asocialmedia architecture

Start with the [system overview](overview.svg) for the application, background workers and notification paths. The [cloud topology](cloud-topology.svg) shows how data, web and compute services connect. Both diagrams use service roles and omit host identities and deployment settings.

![Asocialmedia services, storage and worker connections](overview.svg)

## Follow a request

| Guide or diagram | What to look for |
| --- | --- |
| [Media uploads](uploads.md) | How posts, Gusts and replies reach private storage and become playable |
| [Feed delivery](feed-delivery.svg) | How native, Bluesky and Mastodon posts reach the home timeline, including media checks and visibility filtering |
| [Mastodon](mastodon.md) | Which actions stay local, why a network can look empty and how edits and withdrawals reach readers |
| [Recommendations](recommendation-system.svg) | How Web mixes eligible sources, delegates ranking and validates the returned order |
| [Ordinary messages](encrypted-messages.svg) | Where key recovery and search indexing apply to existing history |
| [Private delivery](private-delivery.svg) | How devices enroll, members approve the switch and the relay handles new messages |

The [private delivery guide](private-delivery.md) explains which history remains recoverable and how account deletion works.

## Update the diagrams

Edit [the overview](overview.svg) and [core topology](cloud-topology.svg) directly. For the four request flows, edit [the renderer](source/render.mjs) or its [icons](source/icons.json). Run these commands from the repository root to regenerate and verify the SVG and Excalidraw files.

```sh
bun docs/architecture/source/render.mjs
bun docs/architecture/source/render.mjs --check
```

The second command checks for stale files without writing anything. The [Excalidraw copies](source/) are editable for design work. Transfer changes to the renderer before regenerating because it overwrites those copies.
