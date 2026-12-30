# [![asocialmedia — The social network that knows you back.](artwork/cover.jpg)](https://asocialmedia.cc)

<p align="center">
  <a href="https://asocialmedia.cc"><strong>Open asocialmedia</strong></a> ·
  <a href="https://github.com/asocialmedia/social/releases">Android releases</a> ·
  <a href="https://asocialmedia.cc/about">About</a> ·
  <a href="../docs/architecture/README.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/sponsors/parazeeknova">Sponsor</a>
</p>

**asocialmedia** is an open-source social network for the web and Android. Follow people on Bluesky and Mastodon, read RSS stories, browse Lemmy discussions, and start a community of your own. You can [explore public posts](https://asocialmedia.cc/discover) without an account.

## From a sketch to a Sunday meetup

Say you want to draw more. Give street art a place in your feed, find a sketchbook club, then ask in the club’s chat if anyone has a spare brush.

[![Three mobile views showing street art selected in feed tuning, Sketchbook Club in the community directory, and a channel planning a Sunday walk at the flower market.](artwork/inside.jpg)](artwork/inside.jpg)

<sub>Mobile views with sample accounts and messages. [See the desktop feed](../apps/web/public/screenshots/home-wide.jpg) · [See the mobile web feed](../apps/web/public/screenshots/home-narrow.jpg)</sub>

**Keep different interests separate.** Save a recommendation profile for street art and another for hiking. Each can stay close to your interests or introduce related topics. Switch to **Latest** for a chronological view or **Following** to catch up with people you follow.

**Give the club a home.** Your first community is free to create. Give recurring conversations their own channels, pin a meeting spot, and keep questions in threads. **Aura** tracks contributions such as posts and replies. Your [community standing](../docs/architecture/README.md#community-history-and-creation) determines when you can open additional communities.

**Share what came out of it.** Post a finished sketch as a **Fleet**, reply underneath it with an **Eddie**, or share a time-lapse as a **Gust**, the short-video format. For a smaller audience, start a direct message or a group chat called a **Den**.

## Where each conversation lives

Sources keep their names and links. You can tell where a post came from and which account you’re using to respond.

| Source | What you can do |
| --- | --- |
| <img src="artwork/sky.png" width="24" alt="" align="center" /> [Bluesky](../docs/architecture/external-sources.md#where-each-action-goes) | Pin a custom feed in its original order or follow selected accounts from a Starter Pack. With a linked account, you can also publish the text of a new Fleet to Bluesky. |
| <img src="artwork/mastodon.png" width="24" alt="" align="center" /> [Mastodon](../docs/architecture/mastodon.md) | Read public posts in Home and Explore. Link your home server to favourite, boost, follow or reply there. An Eddie stays on asocialmedia. |
| <img src="artwork/rss.png" width="24" alt="" align="center" /> [RSS](https://asocialmedia.cc/world) | Read publisher headlines in **World**, save a story, or open the original article. |
| <img src="artwork/lemmy.png" width="24" alt="" align="center" /> [Lemmy](https://asocialmedia.cc/communities) | Read threaded discussions and see which server hosts each community. Share a post into a local conversation or visit the original community on Lemmy. |

## Messages and privacy

Regular DMs and Dens support server-assisted recovery and search. Where **private delivery** is available, everyone in the conversation must approve the switch. It protects new messages. Earlier history keeps its original recovery and search settings. [Compare the two delivery modes](../docs/architecture/private-delivery.md).

We don’t run ads or sell personal data. Nobody can pay for extra reach in the feed. You can [review the privacy policy](https://asocialmedia.cc/privacy) and [see how recommendations work](../docs/architecture/recommendation-system.svg).

## Meet Zeph

The little orange cloud is our mascot. Look for Zeph on a gardener’s apron, a film projector and a very determined penguin.

[![A selection of community banners, Zeph reactions and illustrated chat wallpapers.](artwork/collection.jpg)](ARTWORK.md)

[24 stickers](ARTWORK.md#zeph-reactions) · [12 wallpapers](ARTWORK.md#chat-wallpapers) · [12 community sets](ARTWORK.md#community-art) · [12 profile sets](ARTWORK.md#profile-art)

## [![Under the hood](artwork/infrastructure.jpg)](../docs/architecture/README.md)

Start at **ASM Web** in the second column. Follow the purple lines to see where posts get ranked. The workers on the far right can go offline while the web service keeps ranking posts locally.

<a href="../docs/architecture/cloud-topology.svg"><img src="../docs/architecture/cloud-topology.svg" width="100%" alt="Cloud topology showing data and media services, web and coordination, compute workers, and optional workers. The legend below the diagram explains each traffic path." /></a>

[Open the full-size cloud diagram](../docs/architecture/cloud-topology.svg) · [Read the architecture guide](../docs/architecture/README.md)

| Start with a question | Follow the implementation |
| --- | --- |
| How does a post get into Home? | [Source readers](../apps/protocols) → [Feed delivery](../docs/architecture/feed-delivery.svg) → [Web](../apps/web) and [mobile](../apps/mobile) |
| How does a video become playable? | [Media service](../apps/media) → [Upload and processing guide](../docs/architecture/uploads.md) |
| What happens when a message is sent? | [Messaging code](../packages/messages) → [Ordinary delivery](../docs/architecture/encrypted-messages.svg) or [private delivery](../docs/architecture/private-delivery.svg) |

Want to help with code, design or documentation? Start with the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). You can also [report a bug](https://github.com/asocialmedia/social/issues/new/choose) or [report a security issue privately](SECURITY.md).

[![Keep the lights on. Sponsor on GitHub.](artwork/sponsor.jpg)](https://github.com/sponsors/parazeeknova)

**We keep asocialmedia ad-free.** Every photo we store, video we deliver and feed we refresh costs money. [Sponsor asocialmedia on GitHub](https://github.com/sponsors/parazeeknova) to help cover hosting, storage, bandwidth and ongoing development.

---

<p align="center">
  <strong><a href="https://asocialmedia.cc">asocialmedia</a></strong> · The social network that knows you back.<br />
  Built independently by <a href="https://itssingularity.com">Singularity Works</a>.
</p>

<p align="center">
  <sub>© 2026 Singularity Works · <a href="../LICENSE">AGPL-3.0 code licence</a> · <a href="https://asocialmedia.cc/toc">Brand and artwork terms</a> · <a href="AI_POLICY.md">AI-assisted artwork and contributions</a></sub>
</p>
