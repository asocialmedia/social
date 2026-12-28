import type {
  CommunityChatPermissions,
  CommunityChatRoom,
} from "./community-chat";

export interface ShareAuthor {
  name: string;
  handle: string;
  avatarUrl?: string | null;
  network: "Bluesky" | "Mastodon" | "ASM";
}

export function shareExcerpt(text: string) {
  return text.replaceAll(/\s+/gu, " ").trim();
}

interface Peer {
  id: string;
  avatarUrl: string | null;
  displayName: string;
  username: string;
}
interface Candidate {
  shareScore?: number;
  conversation: {
    type?: string;
    members: readonly {
      userId: string;
      leftAt?: string | Date | null;
      mutedAt?: string | Date | null;
      user: Peer;
    }[];
  };
}

export function shareScore(sent: number, lastActive: number, now: number) {
  const days = Math.max(0, now - lastActive) / 86_400_000;
  return (1 + Math.log2(1 + Math.min(100, Math.max(0, sent)))) / (1 + days / 5);
}

export function suggestedPeople(items: readonly Candidate[], viewer: string) {
  const peers = new Map<string, Peer>();
  // Hermes lacks Array.toSorted. Preserve inbox order for ties.
  const ranked: Candidate[] = [];
  for (const item of items) {
    const index = ranked.findIndex(
      (other) => (other.shareScore ?? 0) < (item.shareScore ?? 0)
    );
    ranked.splice(index === -1 ? ranked.length : index, 0, item);
  }
  for (const { conversation } of ranked) {
    if (conversation.type === "DEN" || conversation.members.length !== 2) {
      continue;
    }
    const self = conversation.members.find((m) => m.userId === viewer);
    const peer = conversation.members.find((m) => m.userId !== viewer);
    if (
      !self ||
      self.leftAt ||
      self.mutedAt ||
      !peer ||
      peer.leftAt ||
      peers.has(peer.userId)
    ) {
      continue;
    }
    peers.set(peer.userId, peer.user);
  }
  return [...peers.values()].slice(0, 8);
}

export function sharedLink(url: string, caption: string) {
  return [caption.trim(), url].filter(Boolean).join("\n");
}

export function sharedMessage(
  postId: string | undefined,
  url: string,
  caption: string
) {
  if (postId && !postId.startsWith("at://")) {
    return {
      type: "post" as const,
      postId,
      content: caption.trim() || undefined,
    };
  }
  return { type: "text" as const, content: sharedLink(url, caption) };
}

export function writableChannels(data: {
  permissions: CommunityChatPermissions;
  channels: CommunityChatRoom[];
}) {
  const { permissions, channels } = data;
  if (
    !permissions.isMember ||
    !permissions.canRead ||
    (!permissions.canSend &&
      !["ANNOUNCEMENT", "LOCKED"].includes(permissions.writeRestriction ?? ""))
  ) {
    return [];
  }
  return channels.filter(
    (room) =>
      room.kind === "CHANNEL" &&
      !room.locked &&
      !room.archived &&
      (room.channelType === "TEXT" || permissions.canManage)
  );
}

interface Community {
  slug: string;
  name: string;
  avatarUrl: string | null;
}
interface Destination {
  id: string;
  title: string;
  subtitle: string;
  avatarUrl: string | null;
}
export interface ChannelShareView {
  community?: Community;
  channelName?: string;
  busy: boolean;
  title: string;
  rows: Destination[];
  error: string;
  back: boolean;
  confirm: boolean;
}

// Every navigation step is read-only until the explicit Send action.
export class ChannelShare {
  private community?: Community;
  private room?: CommunityChatRoom;
  private communities: Community[] = [];
  private rooms: CommunityChatRoom[] = [];
  private busy = false;
  private error = "";
  private sent = false;
  private readonly attempts: Map<string, string>;
  private readonly api: {
    inbox: () => Promise<{ communities: { community: Community }[] }>;
    channels: (slug: string) => Promise<Parameters<typeof writableChannels>[0]>;
    send?: ChannelSend;
    attempts?: Map<string, string>;
    uuid?: () => string;
    update: (view: ChannelShareView) => void;
    done?: () => void;
  };
  constructor(api: ChannelShare["api"]) {
    this.api = api;
    this.attempts = api.attempts ?? new Map();
  }
  snapshot(): ChannelShareView {
    const group = this.community;
    const rows = group
      ? this.rooms.map((room) => ({
          id: room.id,
          title: `#${room.name}`,
          subtitle: `a/${group.slug}`,
          avatarUrl: group.avatarUrl,
        }))
      : this.communities.map((c) => ({
          id: c.slug,
          title: c.name,
          subtitle: `a/${c.slug}`,
          avatarUrl: c.avatarUrl,
        }));
    let title = "Choose a community";
    if (group) {
      title = this.room
        ? `Send to a/${group.slug} · #${this.room.name}?`
        : "Choose a channel";
    }
    return {
      community: group,
      channelName: this.room?.name,
      busy: this.busy,
      title,
      back: Boolean(group),
      confirm: Boolean(this.room),
      rows: this.room ? [] : rows,
      error: this.error,
    };
  }
  private async run(work: () => Promise<void>) {
    if (this.busy || this.sent) {
      return;
    }
    this.error = "";
    this.busy = true;
    this.api.update(this.snapshot());
    try {
      await work();
    } catch {
      this.error = this.room
        ? "Couldn’t send. Retry or choose another channel."
        : "Couldn’t load chats. Try again.";
    }
    this.busy = false;
    this.api.update(this.snapshot());
  }
  load() {
    return this.run(async () => {
      const inbox = await this.api.inbox();
      this.communities = inbox.communities.map((entry) => entry.community);
    });
  }
  choose(id: string) {
    return this.run(async () => {
      if (this.community) {
        this.room = this.rooms.find((room) => room.id === id);
        return;
      }
      const group = this.communities.find((c) => c.slug === id);
      if (!group) {
        return;
      }
      this.rooms = writableChannels(await this.api.channels(group.slug));
      this.community = group;
    });
  }
  back() {
    if (this.busy) {
      return;
    }
    if (this.room) {
      this.room = undefined;
    } else {
      this.community = undefined;
    }
    this.error = "";
    this.api.update(this.snapshot());
  }
  send(url: string, caption: string) {
    return this.run(async () => {
      if (
        !this.room ||
        !this.community ||
        !this.api.send ||
        !this.api.uuid ||
        !this.api.done
      ) {
        return;
      }
      await sendChannelShare(
        this.attempts,
        this.api.uuid,
        this.api.send,
        this.community.slug,
        this.room.id,
        url,
        caption
      );
      this.sent = true;
      this.api.done();
    });
  }
}

// A share appends the canonical URL on its own line. Never treat arbitrary
// external links or lookalike domains as in-app navigation.
export function sharedPostLink(content: string) {
  const start = content.lastIndexOf("\n") + 1;
  const href = content.slice(start);
  if (
    !/^https:\/\/(?:www\.)?asocialmedia\.cc\/(?:posts\/|a\/[\w-]+\/posts\/|network\/bluesky\?uri=|gusts\?id=)[^\s\\]+$/u.test(
      href
    )
  ) {
    return null;
  }
  const url = new URL(href);
  if (
    !/^\/(?:posts\/|a\/[\w-]+\/posts\/|network\/bluesky$|gusts$)/u.test(
      url.pathname
    )
  ) {
    return null;
  }
  return {
    caption: content.slice(0, start),
    href,
    path: url.pathname + url.search,
  };
}

export async function sendChannelShare(
  attempts: Map<string, string>,
  uuid: () => string,
  send: ChannelSend,
  slug: string,
  id: string,
  url: string,
  caption: string
) {
  const content = sharedLink(url, caption);
  const key = JSON.stringify([slug, id, content]);
  const clientId = attempts.get(key) ?? uuid();
  attempts.set(key, clientId);
  await send(slug, id, { clientId, content });
  attempts.delete(key);
}

export function sharedPostTarget(content: string) {
  const link = sharedPostLink(content);
  if (!link) {
    return null;
  }
  const url = new URL(link.href);
  if (url.pathname === "/network/bluesky") {
    const uri = url.searchParams.get("uri");
    return uri &&
      /^at:\/\/did:[\w.:%-]+\/app\.bsky\.feed\.post\/[\w.~-]+$/u.test(uri)
      ? { ...link, uri, postId: null }
      : null;
  }
  const postId =
    url.pathname === "/gusts"
      ? url.searchParams.get("id")
      : url.pathname.match(
          /^\/(?:a\/[\w-]+\/)?posts\/(?<id>[\w-]+)(?:\/[^/]+)?\/?$/u
        )?.groups?.id;
  return postId && /^[\w-]+$/u.test(postId)
    ? { ...link, postId, uri: null }
    : null;
}
type ChannelSend = (
  slug: string,
  room: string,
  input: { clientId: string; content: string }
) => Promise<unknown>;
