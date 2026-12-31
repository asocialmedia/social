"use client";
import type {
  CommunityChatChange,
  CommunityChatMessage,
  CommunityChatMessagePage,
  CommunityChatMemberOption,
  CommunityChatPermissions,
  CommunityChatRoom,
  CommunityChatThreadSummary,
} from "@asm/messages";
import {
  mergeCommunityChatTimeline,
  mergeCommunityChatMemberOptions,
} from "@asm/messages";
// oxlint-disable react/todo -- The current React Compiler lint cannot lower the async try/catch/finally blocks used for visible request and retry states.
// oxlint-disable no-await-in-loop -- Catch-up history pages depend on the cursor returned by the previous page.
// oxlint-disable no-nested-ternary, unicorn/no-nested-ternary, no-negated-condition, unicorn/no-negated-condition, no-void -- Timeline states use compact JSX branches and event handlers intentionally detach requests that manage their own errors.
import { isStickerMessagePayload } from "@asm/messages/payload";
import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import { Input } from "@asm/ui/shadui/input";
import { Textarea } from "@asm/ui/shadui/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  LockKeyhole,
  MessageCircle,
  Pin,
  Reply,
  Send,
  Smile,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { CSSProperties } from "react";
import { createPortal } from "react-dom";

import { useSession } from "@/app/(main)/session-provider";
import { DropdownIndicator } from "@/components/dropdown-indicator";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { SavableSticker } from "@/components/messages/savable-sticker";
import { SharedPostText } from "@/components/messages/shared-post-text";
import { StickerPicker } from "@/components/messages/sticker-picker";
import { communityAccentStyle } from "@/lib/communities/accent";
import {
  cacheCommunityChatChannel,
  CommunityChatChannelsError,
  communityChatChannelsQuery,
} from "@/lib/communities/chat-channels-query";
import { loadCommunityChatResources } from "@/lib/communities/chat-loading";
import {
  communityChatLocation,
  communityChatRoomMatchesLocation,
  navigateCommunityChat,
} from "@/lib/communities/chat-navigation";
import type { CommunityChatSeed } from "@/lib/communities/chat-seed";
import {
  captureCommunityChatAnchor,
  centerCommunityChatMessage,
  restoreCommunityChatAnchor,
} from "@/lib/communities/chat-viewport";
import type { CommunityChatViewportAnchor } from "@/lib/communities/chat-viewport";

import CommunityAvatar from "../card/community-avatar";
import CommunityRoleBadge, {
  isCommunityBadgedRole,
} from "../card/community-role-badge";
import CommunityChannelListHeader from "./community-channel-list-header";
import CommunityChannelSettings from "./community-channel-settings";
import { CommunityChatDetails } from "./community-chat-details";
import { CommunityChatTranscriptSkeleton } from "./community-chat-loading";
import CommunityChatMessageActions from "./community-chat-message-actions";
import CommunityConversationHeader from "./community-conversation-header";
import { CommunityPeople } from "./community-people";
import { useCommunityWorkspace } from "./community-workspace-context";
import {
  communityNavigationChatIconClassName,
  communityNavigationRowClassName,
} from "./community-workspace-navigation";
import JoinButton from "./join-button";

interface CommunityChatProps {
  initial?: CommunityChatSeed;
  accentColor: string;
  avatarUrl: string | null;
  channelId: string;
  threadId?: string;
  communityId: string;
  communityName: string;
  memberCount: number;
  canReviewRequests?: boolean;
  membership: {
    role: "MEMBER" | "MODERATOR" | "OWNER" | "PARTICIPANT";
    status: "ACTIVE" | "PENDING";
  } | null;
  slug: string;
}

interface ChatResponse extends CommunityChatMessagePage {
  permissions: CommunityChatPermissions;
  room: CommunityChatRoom;
}

interface ThreadResponse {
  threads: CommunityChatThreadSummary[];
}

interface MemberResponse {
  members: CommunityChatMemberOption[];
  nextCursor: string | null;
}

interface PendingDraft {
  clientId: string;
  content: string;
  replyToId?: string;
}

function displayName(user: CommunityChatMessage["sender"]): string {
  return user.displayName.trim() || user.username;
}

function formatTime(value: string): string {
  const date = new Date(value);
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function sameLocalDay(left: string, right: string): boolean {
  const a = new Date(left);
  const b = new Date(right);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatDay(value: string): string {
  return new Date(value).toLocaleDateString([], {
    day: "numeric",
    month: "long",
    weekday: "long",
    year: "numeric",
  });
}

function subscribeToChatForeground(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
  };
}

function chatIsForeground() {
  return document.visibilityState === "visible" && document.hasFocus();
}

function chatServerForeground() {
  return false;
}

const ThreadDevices =
  (process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_SECURE_DELIVERY === "1") ||
  (process.env.NODE_ENV === "production" &&
    process.env.NEXT_PUBLIC_SECURE_DELIVERY === "pilot" &&
    Boolean(process.env.NEXT_PUBLIC_ASM_DIRECTORY_KEY))
    ? dynamic(() => import("@/components/messages/secure-devices"), {
        ssr: false,
      })
    : null;

function PrivateThreadDelivery({
  room,
  actor,
}: {
  room: string;
  actor: string;
}) {
  const { data, isError } = useQuery({
    queryKey: ["community-private-delivery", actor, room],
    gcTime: 0,
    retry: false,
    queryFn: async ({
      signal,
    }): Promise<
      import("@/lib/messages/secure/roster").DenMembership | null
    > => {
      const response = await fetch(
        `/api/messages/conversations/${encodeURIComponent(room)}/secure`,
        { signal, cache: "no-store", redirect: "error", mode: "same-origin" }
      );
      if (!response.ok) {
        return null;
      }
      return response.json();
    },
  });
  if (isError || !data || !ThreadDevices) {
    return null;
  }
  return (
    <div className="surface-3d flex items-center gap-3 rounded-xl p-3">
      <ThreadDevices key={data.version} room={room} actor={actor} den={data} />
      <div>
        <p className="text-sm font-medium">Encrypted messages</p>
        <p className="text-muted-foreground text-xs">
          Verify invited devices here. The ordinary thread and its starter stay
          separate.
        </p>
      </div>
    </div>
  );
}

export default function CommunityChat(props: CommunityChatProps) {
  const { user } = useSession();
  return (
    <CommunityChatWorkspace
      key={`${user?.id ?? "guest"}:${props.slug}`}
      {...props}
      userId={user?.id}
    />
  );
}

function CommunityChatWorkspace({
  userId,
  ...props
}: CommunityChatProps & {
  userId?: string;
}) {
  const pathname = usePathname();
  const location = communityChatLocation(pathname, props.slug);
  const channelId = location?.channelId ?? props.channelId;
  const threadId = location ? location.threadId : props.threadId;
  useEffect(() => {
    if (communityChatLocation(pathname, props.slug)) {
      document.title = threadId
        ? "Community thread | asocialmedia"
        : "Community chat | asocialmedia";
    }
  }, [pathname, props.slug, threadId]);
  const client = useQueryClient();
  const channelsQuery = communityChatChannelsQuery(props.slug, userId);
  const { data, error, isError, refetch } = useQuery({
    ...channelsQuery,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const { slug } = props;
  useEffect(() => {
    const refreshStaleChannels = async () => {
      try {
        await client.fetchQuery(communityChatChannelsQuery(slug, userId));
      } catch {
        // The query exposes the error and retry control to the sidebar.
      }
    };
    void refreshStaleChannels();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Refresh stale channels when the room or thread changes.
  }, [client, slug, userId, channelId, threadId]);
  const clearChannels = useCallback(() => {
    void client.resetQueries({
      exact: true,
      queryKey: communityChatChannelsQuery(slug, userId).queryKey,
    });
  }, [client, slug, userId]);
  const accessDenied =
    error instanceof CommunityChatChannelsError &&
    [401, 403, 404].includes(error.status);
  return (
    <CommunityChatTimeline
      key={threadId ?? channelId}
      {...props}
      channelId={channelId}
      threadId={threadId}
      channels={accessDenied ? [] : (data?.channels ?? [])}
      channelsError={isError}
      clearChannels={clearChannels}
      refreshChannels={refetch}
      updateChannel={(channel) =>
        cacheCommunityChatChannel(client, channelsQuery.queryKey, channel)
      }
    />
  );
}

function CommunityChatTimeline({
  initial,
  canReviewRequests,
  accentColor,
  avatarUrl,
  channelId,
  threadId,
  communityId,
  communityName,
  membership,
  slug,
  channels,
  channelsError,
  clearChannels,
  refreshChannels,
  updateChannel,
}: CommunityChatProps & {
  channels: CommunityChatRoom[];
  channelsError: boolean;
  clearChannels: () => void;
  refreshChannels: (options?: { throwOnError?: boolean }) => Promise<unknown>;
  updateChannel: (channel: CommunityChatRoom) => Promise<void>;
}) {
  const {
    community,
    navigation: {
      desktop: desktopNavigation,
      open: communityNavigationOpen,
      setOpen: setCommunityNavigationOpen,
    },
    navigationTarget,
    navigationTriggerRef: channelSelectorRef,
  } = useCommunityWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const isLoggedIn = Boolean(user);
  const routeAnchor = useSearchParams().get("message");
  const seededPage =
    initial?.userId === (user?.id ?? "") &&
    initial.anchor === routeAnchor &&
    communityChatRoomMatchesLocation(initial.page.room, channelId, threadId)
      ? initial.page
      : null;
  const viewerPresent = useSyncExternalStore(
    subscribeToChatForeground,
    chatIsForeground,
    chatServerForeground
  );
  const transcriptRef = useRef<HTMLDivElement>(null);
  const atLatestRef = useRef(true);
  const windowAtLiveTail = useRef(true);
  const latestSequence = useRef(seededPage?.room.nextSequence ?? "0");
  const latestChangeSequence = useRef(seededPage?.room.changeSequence ?? "0");
  const lastReadSequence = useRef("0");
  const viewportAnchor = useRef<CommunityChatViewportAnchor | null>(null);
  const targetMessage = useRef<string | null>(null);
  const [threads, setThreads] = useState<CommunityChatThreadSummary[]>([]);
  const [messages, setMessages] = useState<CommunityChatMessage[]>(
    seededPage?.messages ?? []
  );
  const [permissions, setPermissions] =
    useState<CommunityChatPermissions | null>(seededPage?.permissions ?? null);
  const [room, setRoom] = useState<CommunityChatRoom | null>(
    seededPage?.room ?? null
  );
  const [accessRevoked, setAccessRevoked] = useState(false);
  const [loading, setLoading] = useState(!seededPage);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(
    Boolean(seededPage?.nextBeforeSequence)
  );
  const [threadsError, setThreadsError] = useState(false);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [pendingDraft, setPendingDraft] = useState<PendingDraft | null>(null);
  const [sending, setSending] = useState(false);
  const sendInFlight = useRef(false);
  const activeSend = useRef<AbortController | null>(null);
  useEffect(() => () => activeSend.current?.abort(), []);
  const [pendingSticker, setPendingSticker] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<CommunityChatMessage | null>(
    null
  );
  const [publicThreadSource, setPublicThreadSource] =
    useState<CommunityChatMessage | null>(null);
  const [publicThreadName, setPublicThreadName] = useState("");
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<CommunityChatMessage[]>(
    []
  );
  const [pinsLoading, setPinsLoading] = useState(false);
  const [pinsError, setPinsError] = useState<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const transcriptSize = useRef({ height: 0, width: 0 });
  const [atLatest, setAtLatest] = useState(true);
  const [hasNewActivity, setHasNewActivity] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const closeDetailsRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!toolsOpen) {
      return;
    }
    const trigger = document.activeElement;
    const close = closeDetailsRef.current;
    close?.focus();
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        close?.closest("aside")?.contains(document.activeElement)
      ) {
        setToolsOpen(false);
      }
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [toolsOpen]);
  const [privateThreadOpen, setPrivateThreadOpen] = useState(false);
  const [privateThreadName, setPrivateThreadName] = useState("");
  const [privateThreadStarter, setPrivateThreadStarter] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [memberOptions, setMemberOptions] = useState<
    CommunityChatMemberOption[]
  >([]);
  const [memberCursor, setMemberCursor] = useState<string | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [memberSearchError, setMemberSearchError] = useState<string | null>(
    null
  );
  const memberSearchGeneration = useRef(0);
  const [creatingThread, setCreatingThread] = useState(false);
  const publicThreadRequestId = useRef<string | null>(null);
  const privateThreadRequestId = useRef<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [savingMessage, setSavingMessage] = useState(false);
  const [followingThread, setFollowingThread] = useState(false);
  const [savingThreadPreference, setSavingThreadPreference] = useState(false);
  const latestFetch = useRef<Promise<void> | null>(null);

  const roomUrl = `/api/communities/${slug}/chat/rooms/${threadId ?? channelId}`;
  const threadsUrl = `/api/communities/${slug}/chat/rooms/${channelId}/threads`;
  const followingUrl = threadId
    ? `/api/communities/${slug}/chat/threads/${threadId}/following`
    : null;

  useLayoutEffect(() => {
    const composer = composerRef.current;
    if (composer) {
      composer.style.height = content ? "auto" : "44px";
      composer.style.height = `${Math.min(composer.scrollHeight, 144)}px`;
    }
  }, [content]);

  const appendMessages = useCallback((newMessages: CommunityChatMessage[]) => {
    if (newMessages.length === 0) {
      return;
    }
    if (!atLatestRef.current && transcriptRef.current) {
      viewportAnchor.current = captureCommunityChatAnchor(
        transcriptRef.current
      );
    }
    for (const message of newMessages) {
      if (BigInt(message.sequence) > BigInt(latestSequence.current)) {
        latestSequence.current = message.sequence;
        if (!atLatestRef.current) {
          setHasNewActivity(true);
        }
      }
      if (
        BigInt(message.changeSequence) > BigInt(latestChangeSequence.current)
      ) {
        latestChangeSequence.current = message.changeSequence;
      }
    }
    setMessages((current) => {
      const window = mergeCommunityChatTimeline(current, newMessages, {
        edge: atLatestRef.current ? "newer" : "older",
      });
      if (window.trimmedBefore) {
        setHasOlder(true);
      }
      if (window.trimmedAfter) {
        windowAtLiveTail.current = false;
        setHasNewActivity(true);
      }
      return window.messages;
    });
  }, []);

  const fetchLatest = useCallback(async () => {
    if (latestFetch.current) {
      return latestFetch.current;
    }
    const request = (async () => {
      for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
        const search = `?after=${encodeURIComponent(latestSequence.current)}&limit=100`;
        const response = await fetch(`${roomUrl}/messages${search}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("Couldn't refresh this channel");
        }
        const page = (await response.json()) as ChatResponse;
        setPermissions(page.permissions);
        setRoom(page.room);
        appendMessages(page.messages);
        if (!page.nextAfterSequence) {
          return;
        }
      }
      setHasNewActivity(true);
    })();
    latestFetch.current = request;
    try {
      await request;
    } finally {
      latestFetch.current = null;
    }
  }, [appendMessages, roomUrl]);

  const openWindow = useCallback(
    async (messageId?: string) => {
      const query = new URLSearchParams({ limit: "50" });
      if (messageId) {
        query.set("around", messageId);
      }
      const response = await fetch(`${roomUrl}/messages?${query}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error("This message is no longer available");
      }
      const page = (await response.json()) as ChatResponse;
      targetMessage.current = messageId ?? null;
      viewportAnchor.current = null;
      atLatestRef.current = !messageId;
      windowAtLiveTail.current =
        !messageId || page.messages.at(-1)?.sequence === page.room.nextSequence;
      setAtLatest(!messageId);
      setMessages((current) => {
        const ids = new Set(page.messages.map((message) => message.id));
        return mergeCommunityChatTimeline(
          current.filter((message) => ids.has(message.id)),
          page.messages,
          { edge: "newer" }
        ).messages;
      });
      setPermissions(page.permissions);
      setRoom(page.room);
      setHasOlder(page.nextBeforeSequence !== null);
      setHasNewActivity(
        Boolean(
          messageId && page.messages.at(-1)?.sequence !== page.room.nextSequence
        )
      );
      latestSequence.current = page.room.nextSequence;
      latestChangeSequence.current = page.room.changeSequence;
      const url = new URL(window.location.href);
      if (messageId) {
        url.searchParams.set("message", messageId);
      } else {
        url.searchParams.delete("message");
      }
      window.history.replaceState(null, "", url);
    },
    [roomUrl]
  );

  const refreshThreads = useCallback(async () => {
    const response = await fetch(threadsUrl, { cache: "no-store" });
    if (!response.ok) {
      throw new Error("Couldn't refresh community threads");
    }
    const data = (await response.json()) as ThreadResponse;
    setThreads(data.threads);
    setThreadsError(false);
    setThreadsLoading(false);
  }, [threadsUrl]);

  const fetchChangedMessage = useCallback(
    async (messageId: string) => {
      const response = await fetch(
        `${roomUrl}/messages/${encodeURIComponent(messageId)}`,
        {
          cache: "no-store",
        }
      );
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as { message: CommunityChatMessage };
      appendMessages([data.message]);
    },
    [appendMessages, roomUrl]
  );

  useEffect(() => {
    const controller = new AbortController();
    const anchor = new URLSearchParams(window.location.search).get("message");
    const historyQuery = new URLSearchParams({ limit: "50" });
    if (anchor) {
      historyQuery.set("around", anchor);
    }
    const seed =
      initial?.userId === (user?.id ?? "") &&
      initial.anchor === anchor &&
      communityChatRoomMatchesLocation(initial.page.room, channelId, threadId)
        ? initial.page
        : undefined;
    queueMicrotask(() => {
      loadCommunityChatResources<ChatResponse, ThreadResponse>({
        history: seed,
        messagesUrl: `${roomUrl}/messages?${historyQuery}`,
        onHistory: (page) => {
          if (
            !communityChatRoomMatchesLocation(page.room, channelId, threadId)
          ) {
            setLoadError("This conversation isn't available right now");
            setLoading(false);
            return;
          }
          setPermissions(page.permissions);
          setRoom(page.room);
          setMessages(page.messages);
          setHasOlder(page.nextBeforeSequence !== null);
          latestSequence.current = page.room.nextSequence;
          latestChangeSequence.current = page.room.changeSequence;
          if (anchor) {
            windowAtLiveTail.current =
              page.messages.at(-1)?.sequence === page.room.nextSequence;
            targetMessage.current = anchor;
            atLatestRef.current = false;
            setAtLatest(false);
            setHasNewActivity(
              page.messages.at(-1)?.sequence !== page.room.nextSequence
            );
          }
          setLoading(false);
        },
        onHistoryError: (status) => {
          if (status && [401, 403, 404].includes(status)) {
            clearChannels();
          }
          setLoadError("This conversation isn't available right now");
          setLoading(false);
        },
        onThreads: (data) => {
          setThreads(data.threads);
          setThreadsLoading(false);
        },
        onThreadsError: () => {
          setThreadsError(true);
          setThreadsLoading(false);
        },
        signal: controller.signal,
        threadsUrl,
      });
    });
    return () => controller.abort();
  }, [
    roomUrl,
    threadsUrl,
    channelId,
    threadId,
    clearChannels,
    initial,
    user?.id,
  ]);

  const roomReady = room !== null;
  useEffect(() => {
    if (!roomReady || loading) {
      return;
    }
    const eventsUrl = `${roomUrl}/events?after=${encodeURIComponent(latestChangeSequence.current)}`;
    const source = new EventSource(eventsUrl);
    const refresh = async (event: Event) => {
      const streamEvent = event as MessageEvent<string>;
      let change: CommunityChatChange | null = null;
      try {
        change = JSON.parse(streamEvent.data) as CommunityChatChange;
      } catch {
        change = null;
      }
      if (
        change?.changeSequence &&
        BigInt(change.changeSequence) > BigInt(latestChangeSequence.current)
      ) {
        latestChangeSequence.current = change.changeSequence;
      }
      if (event.type === "reset") {
        try {
          await openWindow(
            atLatestRef.current ? undefined : viewportAnchor.current?.messageId
          );
        } catch {
          setActionError(
            "Couldn't restore this conversation after reconnecting. Please try again."
          );
        }
        return;
      }
      if (change?.kind === "thread.created") {
        try {
          await refreshThreads();
        } catch {
          setActionError("Couldn't refresh community threads.");
        }
      }
      if (change?.kind === "room.updated") {
        try {
          await refreshChannels({ throwOnError: true });
        } catch {
          setActionError("Couldn't refresh community channels.");
        }
      }
      if (change?.kind === "thread.updated") {
        try {
          await refreshThreads();
        } catch {
          setActionError("Couldn't refresh community threads.");
        }
      }
      try {
        if (change?.message) {
          appendMessages([change.message]);
          return;
        }
        const messageId = change?.messageId;
        const isMessageMutation = typeof messageId === "string";
        const refreshRequest = isMessageMutation
          ? fetchChangedMessage(messageId)
          : fetchLatest();
        await refreshRequest;
      } catch {
        setActionError(
          "Live updates paused. Reconnect to refresh the channel."
        );
      }
    };
    source.addEventListener("change", refresh);
    source.addEventListener("reset", refresh);
    source.addEventListener("access-revoked", () => {
      source.close();
      activeSend.current?.abort();
      setAccessRevoked(true);
      setMessages([]);
      setThreads([]);
      setContent("");
      setPendingDraft(null);
      setPermissions(null);
      setRoom(null);
      clearChannels();
      setReplyTarget(null);
      setPublicThreadSource(null);
      setPublicThreadName("");
      setPinsOpen(false);
      setPinnedMessages([]);
      setEditingMessageId(null);
      setEditContent("");
      setConfirmDeleteId(null);
      setPrivateThreadOpen(false);
      setPrivateThreadName("");
      setPrivateThreadStarter("");
      memberSearchGeneration.current += 1;
      setMemberSearchError(null);
      setMembersLoading(false);
      setMemberOptions([]);
      setSelectedMemberIds([]);
      setLoadError("Your access to this conversation changed.");
    });
    source.addEventListener("open", () => setReconnecting(false));
    source.addEventListener("error", () => setReconnecting(true));
    return () => source.close();
  }, [
    appendMessages,
    clearChannels,
    fetchChangedMessage,
    fetchLatest,
    loading,
    openWindow,
    refreshChannels,
    refreshThreads,
    roomReady,
    roomUrl,
  ]);

  // oxlint-disable react/exhaustive-effect-dependencies -- Re-anchor when the bounded transcript window changes, including edits and removals.
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript) {
      return;
    }
    if (targetMessage.current) {
      centerCommunityChatMessage(transcript, targetMessage.current);
      targetMessage.current = null;
      viewportAnchor.current = captureCommunityChatAnchor(transcript);
    } else if (atLatest) {
      transcript.scrollTop = transcript.scrollHeight;
    } else if (viewportAnchor.current) {
      restoreCommunityChatAnchor(transcript, viewportAnchor.current);
    }
  }, [atLatest, messages]);
  // oxlint-enable react/exhaustive-effect-dependencies

  useEffect(() => {
    const transcript = transcriptRef.current;
    if (!transcript || loading || accessRevoked) {
      return;
    }
    const observer = new ResizeObserver(() => {
      transcriptSize.current = {
        height: transcript.clientHeight,
        width: transcript.clientWidth,
      };
      if (atLatestRef.current) {
        transcript.scrollTop = transcript.scrollHeight;
      } else if (viewportAnchor.current) {
        restoreCommunityChatAnchor(transcript, viewportAnchor.current);
      }
    });
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [accessRevoked, loading]);

  const latestVisibleSequence = messages.at(-1)?.sequence ?? null;
  useEffect(() => {
    if (
      !viewerPresent ||
      !permissions?.isMember ||
      !atLatest ||
      !latestVisibleSequence
    ) {
      return;
    }
    if (BigInt(latestVisibleSequence) <= BigInt(lastReadSequence.current)) {
      return;
    }
    lastReadSequence.current = latestVisibleSequence;
    const saveReadState = async () => {
      try {
        const response = await fetch(`${roomUrl}/read`, {
          body: JSON.stringify({ readSequence: latestVisibleSequence }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
        if (response.ok) {
          void queryClient.invalidateQueries({
            queryKey: ["community-chat", slug, "channels", user?.id ?? "guest"],
          });
          void queryClient.invalidateQueries({
            queryKey: ["community-chat-inbox", user?.id],
          });
        } else {
          lastReadSequence.current = "0";
        }
      } catch {
        lastReadSequence.current = "0";
      }
    };
    // oxlint-disable-next-line no-void -- The effect persists read state without blocking the transcript render.
    void saveReadState();
  }, [
    atLatest,
    latestVisibleSequence,
    permissions?.isMember,
    queryClient,
    roomUrl,
    slug,
    user?.id,
    viewerPresent,
  ]);

  useEffect(() => {
    if (!followingUrl || !user) {
      return;
    }
    let cancelled = false;
    const loadFollowing = async () => {
      try {
        const response = await fetch(followingUrl, { cache: "no-store" });
        if (!response.ok) {
          return;
        }
        const result = (await response.json()) as { following: boolean };
        if (!cancelled) {
          setFollowingThread(result.following);
        }
      } catch {
        if (!cancelled) {
          setFollowingThread(false);
        }
      }
    };
    // oxlint-disable-next-line no-void -- The follow preference loads alongside the selected thread.
    void loadFollowing();
    return () => {
      cancelled = true;
    };
  }, [followingUrl, user]);

  const updateThreadFollowing = useCallback(async () => {
    if (!followingUrl || savingThreadPreference) {
      return;
    }
    setSavingThreadPreference(true);
    try {
      const response = await fetch(followingUrl, {
        body: JSON.stringify({ following: !followingThread }),
        headers: { "content-type": "application/json" },
        method: "PATCH",
      });
      if (!response.ok) {
        throw new Error("Couldn't update this thread preference");
      }
      const result = (await response.json()) as { following: boolean };
      setFollowingThread(result.following);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn't update this thread preference"
      );
    } finally {
      setSavingThreadPreference(false);
    }
  }, [followingThread, followingUrl, savingThreadPreference]);

  const loadOlder = useCallback(async () => {
    const [first] = messages;
    if (!first || loadingOlder || !hasOlder) {
      return;
    }
    setLoadingOlder(true);
    try {
      const response = await fetch(
        `${roomUrl}/messages?before=${encodeURIComponent(first.sequence)}&limit=50`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        throw new Error("Couldn't load earlier messages");
      }
      const page = (await response.json()) as ChatResponse;
      setHasOlder(page.nextBeforeSequence !== null);
      if (transcriptRef.current && page.messages.length > 0) {
        viewportAnchor.current = captureCommunityChatAnchor(
          transcriptRef.current
        );
      }
      setMessages((current) => {
        const window = mergeCommunityChatTimeline(current, page.messages, {
          edge: "older",
        });
        if (window.trimmedAfter) {
          windowAtLiveTail.current = false;
          setHasNewActivity(true);
        }
        return window.messages;
      });
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn't load earlier messages"
      );
    } finally {
      setLoadingOlder(false);
    }
  }, [hasOlder, loadingOlder, messages, roomUrl]);

  const onTranscriptScroll = useCallback(() => {
    const transcript = transcriptRef.current;
    if (!transcript) {
      return;
    }
    const size = transcriptSize.current;
    if (
      size.height !== transcript.clientHeight ||
      size.width !== transcript.clientWidth
    ) {
      transcriptSize.current = {
        height: transcript.clientHeight,
        width: transcript.clientWidth,
      };
      if (atLatestRef.current) {
        transcript.scrollTop = transcript.scrollHeight;
      } else if (viewportAnchor.current) {
        restoreCommunityChatAnchor(transcript, viewportAnchor.current);
      }
      return;
    }
    const nearLatest =
      windowAtLiveTail.current &&
      transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight <
        64;
    atLatestRef.current = nearLatest;
    viewportAnchor.current = captureCommunityChatAnchor(transcript);
    setAtLatest(nearLatest);
    if (nearLatest) {
      setHasNewActivity(false);
    } else if (transcript.scrollTop < 40 && hasOlder) {
      void loadOlder();
    }
  }, [hasOlder, loadOlder]);

  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const sendSticker = async (stickerId: string, clientId: string) => {
    if (sendInFlight.current || pendingDraft || !permissions?.canSend) {
      return false;
    }
    const controller = new AbortController();
    activeSend.current = controller;
    sendInFlight.current = true;
    setPendingSticker(clientId);
    setSending(true);
    try {
      const response = await fetch(`${roomUrl}/messages`, {
        body: JSON.stringify({
          clientId,
          replyToId: replyTarget?.id,
          stickerId,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15_000),
        ]),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Sticker didn't send");
      }
      const result = (await response.json()) as {
        message: CommunityChatMessage;
      };
      if (controller.signal.aborted) {
        return false;
      }
      if (atLatestRef.current) {
        appendMessages([result.message]);
      } else {
        setHasNewActivity(true);
      }
      setReplyTarget(null);
      setSendError(null);
      return true;
    } catch (error) {
      if (controller.signal.aborted) {
        return false;
      }
      setSendError(
        error instanceof Error ? error.message : "Sticker didn't send"
      );
      return false;
    } finally {
      activeSend.current = null;
      sendInFlight.current = false;
      setPendingSticker(null);
      setSending(false);
    }
  };

  const send = useCallback(
    async (retry = false) => {
      const outgoing = retry
        ? pendingDraft
        : {
            clientId: crypto.randomUUID(),
            content: content.trim(),
            replyToId: replyTarget?.id,
          };
      if (
        !outgoing?.content ||
        (!retry && pendingDraft) ||
        sendInFlight.current ||
        !permissions?.canSend
      ) {
        return;
      }
      const controller = new AbortController();
      activeSend.current = controller;
      sendInFlight.current = true;
      setPendingDraft(outgoing);
      setSending(true);
      setSendError(null);
      if (!retry) {
        setContent("");
        setReplyTarget(null);
      }
      try {
        const response = await fetch(`${roomUrl}/messages`, {
          body: JSON.stringify(outgoing),
          headers: { "content-type": "application/json" },
          method: "POST",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15_000),
          ]),
        });
        if (!response.ok) {
          const data = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(data?.error ?? "Message didn't send");
        }
        const result = (await response.json()) as {
          message: CommunityChatMessage;
        };
        if (controller.signal.aborted) {
          return;
        }
        if (atLatestRef.current) {
          appendMessages([result.message]);
        } else {
          setHasNewActivity(true);
        }
        setPendingDraft(null);
        if (atLatestRef.current) {
          setAtLatest(true);
          setHasNewActivity(false);
          requestAnimationFrame(() => {
            if (transcriptRef.current) {
              transcriptRef.current.scrollTop =
                transcriptRef.current.scrollHeight;
            }
          });
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setSendError(
          error instanceof Error ? error.message : "Message didn't send"
        );
        setPendingDraft(outgoing);
      } finally {
        activeSend.current = null;
        sendInFlight.current = false;
        setSending(false);
      }
    },
    [
      appendMessages,
      content,
      pendingDraft,
      replyTarget,
      permissions?.canSend,
      roomUrl,
    ]
  );

  useEffect(() => {
    const queryText = memberSearch.trim();
    if (!privateThreadOpen || queryText.length < 2) {
      return;
    }
    const controller = new AbortController();
    const generation = memberSearchGeneration.current;
    const timer = setTimeout(async () => {
      setMembersLoading(true);
      const query = new URLSearchParams({ limit: "20", q: queryText });
      try {
        const response = await fetch(
          `/api/communities/${slug}/chat/members?${query}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error("Couldn't search community members");
        }
        const page = (await response.json()) as MemberResponse;
        if (
          !controller.signal.aborted &&
          generation === memberSearchGeneration.current
        ) {
          setMemberOptions(page.members);
          setMemberCursor(page.nextCursor);
          setMemberSearchError(null);
        }
      } catch {
        if (
          !controller.signal.aborted &&
          generation === memberSearchGeneration.current
        ) {
          setMemberOptions([]);
          setMemberCursor(null);
          setMemberSearchError(
            "Couldn’t search members. Change your search to try again."
          );
        }
      } finally {
        if (
          !controller.signal.aborted &&
          generation === memberSearchGeneration.current
        ) {
          setMembersLoading(false);
        }
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberSearch, privateThreadOpen, slug]);

  const loadMoreMembers = useCallback(async () => {
    if (!memberCursor || membersLoading || memberSearch.trim().length < 2) {
      return;
    }
    setMembersLoading(true);
    const generation = memberSearchGeneration.current;
    try {
      const query = new URLSearchParams({
        cursor: memberCursor,
        limit: "20",
        q: memberSearch.trim(),
      });
      const response = await fetch(
        `/api/communities/${slug}/chat/members?${query}`,
        {
          cache: "no-store",
        }
      );
      if (!response.ok) {
        throw new Error("Couldn't load more members");
      }
      const page = (await response.json()) as MemberResponse;
      if (generation === memberSearchGeneration.current) {
        setMemberOptions((current) =>
          mergeCommunityChatMemberOptions(current, page.members)
        );
        setMemberCursor(page.nextCursor);
      }
    } catch (error) {
      if (generation === memberSearchGeneration.current) {
        setMemberSearchError(
          error instanceof Error ? error.message : "Couldn't load more members"
        );
      }
    } finally {
      if (generation === memberSearchGeneration.current) {
        setMembersLoading(false);
      }
    }
  }, [memberCursor, memberSearch, membersLoading, slug]);

  const createPublicThread = useCallback(
    async (sourceMessageId: string) => {
      if (creatingThread) {
        return;
      }
      setCreatingThread(true);
      setActionError(null);
      publicThreadRequestId.current ??= crypto.randomUUID();
      try {
        const response = await fetch(threadsUrl, {
          body: JSON.stringify({
            clientId: publicThreadRequestId.current,
            name: publicThreadName.trim(),
            sourceMessageId,
            visibility: "PUBLIC",
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          thread?: CommunityChatRoom;
        } | null;
        if (!response.ok || !data?.thread) {
          throw new Error(data?.error ?? "Couldn't start a thread");
        }
        navigateCommunityChat(
          `/a/${slug}/chat/${channelId}/threads/${data.thread.id}`
        );
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Couldn't start a thread"
        );
      } finally {
        setCreatingThread(false);
      }
    },
    [channelId, creatingThread, publicThreadName, slug, threadsUrl]
  );

  const createPrivateThread = useCallback(async () => {
    if (
      creatingThread ||
      !privateThreadName.trim() ||
      !privateThreadStarter.trim()
    ) {
      return;
    }
    setCreatingThread(true);
    setActionError(null);
    privateThreadRequestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch(threadsUrl, {
        body: JSON.stringify({
          clientId: privateThreadRequestId.current,
          inviteeUserIds: selectedMemberIds,
          name: privateThreadName.trim(),
          starterContent: privateThreadStarter,
          visibility: "PRIVATE",
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const data = (await response.json().catch(() => null)) as {
        error?: string;
        thread?: CommunityChatRoom;
      } | null;
      if (!response.ok || !data?.thread) {
        throw new Error(data?.error ?? "Couldn't create a private thread");
      }
      setPrivateThreadOpen(false);
      privateThreadRequestId.current = null;
      setPrivateThreadName("");
      setPrivateThreadStarter("");
      setMemberSearch("");
      setMemberOptions([]);
      setMemberCursor(null);
      setSelectedMemberIds([]);
      navigateCommunityChat(
        `/a/${slug}/chat/${channelId}/threads/${data.thread.id}`
      );
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn't create a private thread"
      );
    } finally {
      setCreatingThread(false);
    }
  }, [
    channelId,
    creatingThread,
    privateThreadName,
    privateThreadStarter,
    selectedMemberIds,
    slug,
    threadsUrl,
  ]);

  const saveMessageEdit = useCallback(
    async (message: CommunityChatMessage) => {
      if (savingMessage || !editContent.trim()) {
        return;
      }
      setSavingMessage(true);
      setActionError(null);
      try {
        const response = await fetch(
          `/api/communities/${slug}/chat/messages/${message.id}`,
          {
            body: JSON.stringify({
              content: editContent,
              revision: message.revision,
            }),
            headers: { "content-type": "application/json" },
            method: "PATCH",
          }
        );
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          message?: CommunityChatMessage;
        } | null;
        if (!response.ok || !data?.message) {
          throw new Error(data?.error ?? "Couldn't edit this message");
        }
        appendMessages([data.message]);
        setEditingMessageId(null);
        setEditContent("");
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Couldn't edit this message"
        );
      } finally {
        setSavingMessage(false);
      }
    },
    [appendMessages, editContent, savingMessage, slug]
  );

  const removeMessage = useCallback(
    async (message: CommunityChatMessage) => {
      if (savingMessage) {
        return;
      }
      setSavingMessage(true);
      setActionError(null);
      try {
        const response = await fetch(
          `/api/communities/${slug}/chat/messages/${message.id}`,
          {
            body: JSON.stringify({ revision: message.revision }),
            headers: { "content-type": "application/json" },
            method: "DELETE",
          }
        );
        const data = (await response.json().catch(() => null)) as {
          error?: string;
          message?: CommunityChatMessage;
        } | null;
        if (!response.ok || !data?.message) {
          throw new Error(data?.error ?? "Couldn't remove this message");
        }
        appendMessages([data.message]);
        setConfirmDeleteId(null);
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : "Couldn't remove this message"
        );
      } finally {
        setSavingMessage(false);
      }
    },
    [appendMessages, savingMessage, slug]
  );

  const loadPins = useCallback(async () => {
    setPinsLoading(true);
    setPinsError(null);
    try {
      const response = await fetch(`${roomUrl}/pins`, { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Couldn't load pinned messages");
      }
      const result = (await response.json()) as {
        messages: CommunityChatMessage[];
      };
      setPinnedMessages(result.messages);
    } catch (error) {
      setPinsError(
        error instanceof Error ? error.message : "Couldn't load pinned messages"
      );
    } finally {
      setPinsLoading(false);
    }
  }, [roomUrl]);

  const reactToMessage = useCallback(
    async (message: CommunityChatMessage, emoji: string) => {
      try {
        const response = await fetch(`${roomUrl}/reactions`, {
          body: JSON.stringify({
            emoji,
            messageId: message.id,
            reacted: !message.reactions?.some(
              (reaction) => reaction.emoji === emoji && reaction.reacted
            ),
          }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
        if (!response.ok) {
          throw new Error("Couldn't update your reaction");
        }
        await fetchChangedMessage(message.id);
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : "Couldn't update your reaction"
        );
      }
    },
    [fetchChangedMessage, roomUrl]
  );

  const pinMessage = useCallback(
    async (message: CommunityChatMessage) => {
      try {
        const response = await fetch(`${roomUrl}/pins`, {
          body: JSON.stringify({
            messageId: message.id,
            pinned: !message.pinned,
          }),
          headers: { "content-type": "application/json" },
          method: "PATCH",
        });
        if (!response.ok) {
          throw new Error("Couldn't update this pin");
        }
        await fetchChangedMessage(message.id);
        if (pinsOpen) {
          await loadPins();
        }
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Couldn't update this pin"
        );
      }
    },
    [fetchChangedMessage, loadPins, pinsOpen, roomUrl]
  );

  const copyMessageLink = useCallback(async (messageId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("message", messageId);
    try {
      await navigator.clipboard.writeText(url.toString());
      setStatusMessage("Message link copied");
    } catch {
      setActionError("Couldn't copy the message link. Please try again.");
    }
  }, []);

  const jumpToMessage = useCallback(
    async (messageId?: string) => {
      try {
        await openWindow(messageId);
        setPinsOpen(false);
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Couldn't open this message"
        );
      }
    },
    [openWindow]
  );

  const startPublicThread = useCallback((message: CommunityChatMessage) => {
    publicThreadRequestId.current = crypto.randomUUID();
    setPublicThreadSource(message);
    setPublicThreadName(
      message.payload?.type === "text"
        ? message.payload.content.split("\n")[0]?.slice(0, 64).trim() ||
            "New thread"
        : "New thread"
    );
    setActionError(null);
  }, []);

  const sortedMessages = messages;
  const channelName =
    room?.name ??
    channels.find((item) => item.id === channelId)?.name ??
    "conversation";
  const canManage = permissions?.canManage ?? false;
  const canSend = permissions?.canSend ?? false;
  const threadRoot = threadId
    ? threads.find((thread) => thread.room.id === threadId)?.sourceMessage
    : null;
  const restrictionCopy = {
    ANNOUNCEMENT:
      "Only community owners and moderators can post in this announcement channel.",
    ARCHIVED: "This conversation is archived. Its history is still available.",
    BANNED: "You are banned from contributing to this community.",
    JOIN: "Join this community to send messages.",
    LOCKED:
      "Community staff have locked this conversation. You can still read its history.",
    PENDING:
      "Your membership request is waiting for approval. You can read public channels while you wait.",
    TIMEOUT:
      "You are timed out from contributing to this community. You can still read along.",
  };

  const channelList = (
    <div className="flex min-h-0 flex-1 flex-col">
      <CommunityChannelListHeader
        count={channels.length}
        onCreated={
          canManage
            ? async (channel) => {
                await updateChannel(channel);
                if (!desktopNavigation) {
                  setCommunityNavigationOpen(false);
                }
                navigateCommunityChat(`/a/${slug}/chat/${channel.id}`);
              }
            : undefined
        }
        slug={slug}
      />
      {channelsError ? (
        <div className="text-muted-foreground px-5 py-2 text-xs">
          Couldn’t load channels.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => refreshChannels()}
          >
            Try again
          </button>
        </div>
      ) : null}
      <div className="hide-native-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {channels.map((channel) => (
          <button
            aria-current={
              !threadId && channel.id === channelId ? "page" : undefined
            }
            className={communityNavigationRowClassName(
              !threadId && channel.id === channelId
            )}
            key={channel.id}
            onClick={() => {
              if (!desktopNavigation) {
                setCommunityNavigationOpen(false);
              }
              navigateCommunityChat(`/a/${slug}/chat/${channel.id}`);
            }}
            type="button"
          >
            <MessageCircle
              aria-hidden="true"
              className={communityNavigationChatIconClassName(
                !threadId && channel.id === channelId
              )}
            />
            <span className="min-w-0 flex-1 truncate text-sm">
              {channel.name}
            </span>
            {channel.channelType === "ANNOUNCEMENT" ? (
              <span className="text-muted-foreground/75 shrink-0 text-[10px] font-medium">
                Staff
              </span>
            ) : null}
          </button>
        ))}
        <div className="border-border/60 mt-3 border-t pt-1">
          <h2 className="text-muted-foreground flex min-h-8 items-center px-3 text-xs font-semibold">
            Threads
          </h2>
          {threadsLoading ? (
            <output className="text-muted-foreground block px-3 py-2 text-xs">
              Loading threads…
            </output>
          ) : null}
          {threadsError ? (
            <div className="text-muted-foreground px-3 py-2 text-xs">
              Couldn’t load threads.{" "}
              <button
                type="button"
                className="underline"
                onClick={async () => {
                  try {
                    await refreshThreads();
                  } catch {
                    setThreadsError(true);
                  }
                }}
              >
                Try again
              </button>
            </div>
          ) : null}
          {!threadsLoading && !threadsError && threads.length === 0 ? (
            <p className="text-muted-foreground px-3 py-2 text-xs leading-relaxed">
              No threads yet.
            </p>
          ) : (
            threads.map((thread) => (
              <button
                aria-current={threadId === thread.room.id ? "page" : undefined}
                className={communityNavigationRowClassName(
                  threadId === thread.room.id,
                  true
                )}
                key={thread.room.id}
                onClick={() => {
                  if (!desktopNavigation) {
                    setCommunityNavigationOpen(false);
                  }
                  navigateCommunityChat(
                    `/a/${slug}/chat/${channelId}/threads/${thread.room.id}`
                  );
                }}
                type="button"
              >
                {thread.room.visibility === "PRIVATE" ? (
                  <LockKeyhole aria-hidden="true" className="size-4 shrink-0" />
                ) : (
                  <MessageCircle
                    aria-hidden="true"
                    className={communityNavigationChatIconClassName(
                      threadId === thread.room.id
                    )}
                  />
                )}
                <span
                  className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-[1.35] wrap-anywhere"
                  title={thread.room.name}
                >
                  {thread.room.name}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );

  const callToChat =
    loading || canSend || !isLoggedIn ? null : (
      <div className="border-border/60 bg-muted/35 mx-4 mb-3 rounded-2xl border px-4 py-3 text-sm">
        {membership || permissions?.writeRestriction === "BANNED" ? (
          <p className="text-muted-foreground">
            {permissions?.writeRestriction
              ? restrictionCopy[permissions.writeRestriction]
              : "You can read this conversation, but sending messages is unavailable right now."}
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-foreground font-semibold">
                Join the conversation
              </p>
              <p className="text-muted-foreground mt-0.5 text-xs">
                Become a member to write in this community.
              </p>
            </div>
            <JoinButton
              className="w-auto"
              communityId={communityId}
              initialMembership={membership}
              isLoggedIn
              slug={slug}
            />
          </div>
        )}
      </div>
    );

  if (accessRevoked) {
    return (
      <section
        className="flex flex-1 flex-col items-center justify-center gap-4 p-6"
        role="alert"
      >
        <p>Your access to this conversation changed.</p>
        {navigationTarget
          ? createPortal(<span hidden />, navigationTarget)
          : null}
        <Button asChild variant="premium">
          <Link href={`/a/${slug}`}>Back to community</Link>
        </Button>
      </section>
    );
  }

  return (
    <section
      aria-label={`${communityName} chat`}
      className="community-accent-scope relative flex min-h-0 flex-1 flex-col"
      style={communityAccentStyle(accentColor) as CSSProperties}
    >
      {navigationTarget ? createPortal(channelList, navigationTarget) : null}
      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setPublicThreadSource(null);
          }
        }}
        open={!loadError && publicThreadSource !== null}
      >
        <DialogContent
          className="community-accent-scope sm:max-w-lg"
          style={communityAccentStyle(accentColor)}
        >
          <DialogHeader>
            <DialogTitle>Start a thread</DialogTitle>
            <DialogDescription>
              Give this conversation a name. Everyone with access to
              {channels.find((channel) => channel.id === channelId)?.name ??
                channelName}{" "}
              can read and join it.
            </DialogDescription>
          </DialogHeader>
          {publicThreadSource?.payload?.type === "text" ? (
            <blockquote className="border-l-2 border-[var(--community-accent-resolved)] pl-3 text-sm">
              <span className="text-foreground mb-1 block font-semibold">
                {displayName(publicThreadSource.sender)}
              </span>
              <p className="text-muted-foreground line-clamp-3 whitespace-pre-wrap">
                {publicThreadSource.payload.content}
              </p>
            </blockquote>
          ) : null}
          <form
            className="grid gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (publicThreadSource) {
                await createPublicThread(publicThreadSource.id);
              }
            }}
          >
            <label
              className="grid gap-1.5 text-sm font-medium"
              htmlFor="public-thread-name"
            >
              Thread name
              <Input
                id="public-thread-name"
                autoFocus
                maxLength={64}
                onChange={(event) => setPublicThreadName(event.target.value)}
                required
                value={publicThreadName}
              />
            </label>
            {actionError ? (
              <p className="text-destructive text-sm" role="alert">
                {actionError}
              </p>
            ) : null}
            <Button
              disabled={creatingThread || !publicThreadName.trim()}
              type="submit"
              variant="premium"
            >
              {creatingThread ? "Starting…" : "Start thread"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        onOpenChange={(open) => {
          setPinsOpen(open);
          if (open) {
            void loadPins();
          }
        }}
        open={!loadError && pinsOpen}
      >
        <DialogContent
          className="community-accent-scope max-h-[80dvh] overflow-y-auto sm:max-w-xl"
          style={communityAccentStyle(accentColor)}
        >
          <DialogHeader>
            <DialogTitle>Pinned messages</DialogTitle>
            <DialogDescription>
              Messages community staff saved in {channelName}.
            </DialogDescription>
          </DialogHeader>
          {pinsLoading ? (
            <output className="text-muted-foreground block py-6 text-sm">
              Loading pinned messages…
            </output>
          ) : pinsError ? (
            <div role="alert">
              <p className="text-destructive text-sm">{pinsError}</p>
              <Button onClick={loadPins} variant="ghost">
                Try again
              </Button>
            </div>
          ) : pinnedMessages.length === 0 ? (
            <div className="py-8 text-center">
              <Pin className="text-muted-foreground mx-auto mb-3 size-6" />
              <p className="font-semibold">No pinned messages yet</p>
              <p className="text-muted-foreground mt-1 text-sm">
                Useful links and community updates can live here.
              </p>
            </div>
          ) : (
            <div className="grid gap-3">
              {pinnedMessages.map((message) => (
                <button
                  className="surface-3d rounded-xl! p-4 text-left"
                  key={message.id}
                  onClick={() => void jumpToMessage(message.id)}
                  type="button"
                >
                  <span className="text-foreground block text-sm font-bold">
                    {displayName(message.sender)}
                  </span>
                  <span className="text-muted-foreground mt-1 line-clamp-4 block text-sm whitespace-pre-wrap">
                    {message.payload?.type === "text"
                      ? message.payload.content
                      : "Message"}
                  </span>
                  <span className="mt-3 block text-xs font-medium text-[var(--community-accent-resolved)]">
                    Jump to message →
                  </span>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <div className="border-border/60 flex min-h-0 flex-1 overflow-hidden border-b">
        <div
          className={`min-h-0 min-w-0 flex-1 flex-col ${toolsOpen ? "hidden xl:flex" : "flex"}`}
        >
          <CommunityConversationHeader
            toolsOpen={toolsOpen}
            onTools={() => setToolsOpen(!toolsOpen)}
            accentColor={accentColor}
            avatarUrl={avatarUrl}
            browseButtonRef={channelSelectorRef}
            channelId={channelId}
            channelName={channelName}
            channelsOpen={communityNavigationOpen}
            communityName={communityName}
            onBrowse={() =>
              setCommunityNavigationOpen(!communityNavigationOpen)
            }
            reconnecting={reconnecting}
            slug={slug}
            thread={Boolean(threadId)}
          />
          {actionError || statusMessage ? (
            <div
              className="border-border/60 flex items-center justify-between gap-3 border-b px-4 py-2 text-xs"
              role={actionError ? "alert" : "status"}
            >
              <span
                className={
                  actionError ? "text-destructive" : "text-muted-foreground"
                }
              >
                {actionError ?? statusMessage}
              </span>
              <Button
                aria-label="Dismiss message"
                className="size-7 shrink-0"
                onClick={() => {
                  setActionError(null);
                  setStatusMessage(null);
                }}
                size="icon"
                variant="ghost"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          ) : null}
          {threadRoot ? (
            <details className="group/disclosure border-border/50 shrink-0 border-b px-4 text-xs">
              <summary className="text-muted-foreground focus-visible:outline-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 wrap-anywhere">
                  Thread started by {displayName(threadRoot.sender)}
                </span>
                <DropdownIndicator />
              </summary>
              <p className="text-foreground/80 mb-2 max-h-24 overflow-y-auto whitespace-pre-wrap">
                {threadRoot.payload?.type === "text"
                  ? threadRoot.payload.content
                  : "The original message was deleted. Replies remain in this thread."}
              </p>
            </details>
          ) : null}

          {!threadId ? (
            <Dialog
              open={privateThreadOpen}
              onOpenChange={(open) => {
                setPrivateThreadOpen(open);
                if (!open) {
                  memberSearchGeneration.current += 1;
                  privateThreadRequestId.current = null;
                  setMemberOptions([]);
                  setMemberCursor(null);
                }
              }}
            >
              <DialogContent className="max-h-[85dvh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Start a private thread</DialogTitle>
                  <DialogDescription>
                    Only invited active members and community owners or
                    moderators can read this conversation. Staff can inspect and
                    moderate it. Its privacy cannot be changed later.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-2">
                  <Input
                    aria-label="Private thread name"
                    className="min-h-11"
                    maxLength={64}
                    onChange={(event) =>
                      setPrivateThreadName(event.target.value)
                    }
                    placeholder="What’s this conversation about?"
                    value={privateThreadName}
                  />
                  <Textarea
                    aria-label="Private thread starter message"
                    className="min-h-16 resize-y text-sm"
                    maxLength={4000}
                    onChange={(event) =>
                      setPrivateThreadStarter(event.target.value)
                    }
                    placeholder="Add a first message"
                    value={privateThreadStarter}
                  />
                  <Input
                    aria-label="Find community members to invite"
                    className="min-h-11"
                    autoComplete="off"
                    onChange={(event) => {
                      const query = event.target.value;
                      memberSearchGeneration.current += 1;
                      setMemberSearch(query);
                      setMemberOptions([]);
                      setMemberCursor(null);
                      setMembersLoading(query.trim().length >= 2);
                      setMemberSearchError(null);
                    }}
                    placeholder="Find members by name or username"
                    value={memberSearch}
                  />
                  {selectedMemberIds.length > 0 ? (
                    <p className="text-muted-foreground text-xs">
                      {selectedMemberIds.length} member
                      {selectedMemberIds.length === 1 ? "" : "s"} invited
                    </p>
                  ) : null}
                  {membersLoading ? (
                    <p className="text-muted-foreground text-xs">
                      Searching members…
                    </p>
                  ) : null}
                  {memberSearchError ? (
                    <p role="alert" className="text-destructive text-xs">
                      {memberSearchError}
                    </p>
                  ) : null}
                  <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                    {memberOptions.map((member) => {
                      const selected = selectedMemberIds.includes(member.id);
                      return (
                        <button
                          aria-pressed={selected}
                          disabled={!selected && selectedMemberIds.length >= 50}
                          className={`chip-3d min-h-11 rounded-full px-3 py-1.5 text-xs ${selected ? "text-foreground" : "text-muted-foreground"}`}
                          key={member.id}
                          onClick={() =>
                            setSelectedMemberIds((current) =>
                              selected
                                ? current.filter((id) => id !== member.id)
                                : current.length < 50
                                  ? [...current, member.id]
                                  : current
                            )
                          }
                          type="button"
                        >
                          {member.displayName}{" "}
                          <span className="opacity-60">@{member.username}</span>
                        </button>
                      );
                    })}
                  </div>
                  {memberCursor ? (
                    <Button
                      className="min-h-11 w-fit text-xs"
                      disabled={membersLoading}
                      onClick={async () => {
                        await loadMoreMembers();
                      }}
                      variant="ghost"
                    >
                      Show more members
                    </Button>
                  ) : null}
                  <div className="flex flex-col items-end gap-2">
                    {actionError ? (
                      <p role="alert" className="text-destructive text-xs">
                        {actionError}
                      </p>
                    ) : null}
                    <Button
                      className="min-h-11"
                      disabled={
                        creatingThread ||
                        !privateThreadName.trim() ||
                        !privateThreadStarter.trim()
                      }
                      onClick={async () => {
                        await createPrivateThread();
                      }}
                      variant="premium"
                    >
                      {creatingThread
                        ? "Opening thread…"
                        : "Create private thread"}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          ) : null}

          {loadError ? (
            <div className="border-destructive/25 bg-destructive/5 m-4 rounded-2xl border p-4">
              <p className="text-foreground text-sm font-semibold">
                Chat didn’t load
              </p>
              <p className="text-muted-foreground mt-1 text-xs">{loadError}</p>
              <Button
                className="mt-3 h-8"
                onClick={() => router.refresh()}
                variant="premium"
              >
                Try again
              </Button>
            </div>
          ) : (
            <>
              <div
                aria-live="polite"
                className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pt-6 pb-3 [overflow-anchor:none] sm:px-5"
                onScroll={onTranscriptScroll}
                ref={transcriptRef}
                role="log"
                aria-label={`${channelName} messages`}
              >
                {loadingOlder ? (
                  <p className="text-muted-foreground mb-3 text-center text-xs">
                    Finding earlier messages…
                  </p>
                ) : null}
                {loading ? (
                  <CommunityChatTranscriptSkeleton />
                ) : sortedMessages.length === 0 ? (
                  <div className="m-auto max-w-sm py-16 text-center">
                    <CommunityAvatar
                      accentColor={accentColor}
                      avatarUrl={avatarUrl}
                      className="mx-auto size-14"
                      name={communityName}
                      slug={slug}
                    />
                    <p className="text-foreground mt-4 text-base font-bold">
                      A fresh place to start
                    </p>
                    <p className="text-muted-foreground mt-1 text-sm">
                      {threadId
                        ? "No replies yet."
                        : `Welcome to ${channelName}.`}{" "}
                      {canSend
                        ? threadId
                          ? "Be the first to reply."
                          : "Say hello to the community."
                        : "Community conversations will appear here."}
                    </p>
                  </div>
                ) : (
                  <div className="mt-auto">
                    {sortedMessages.map((message, index) => {
                      const previous = sortedMessages[index - 1];
                      const linkedThread = threads.find(
                        (thread) => thread.sourceMessage?.id === message.id
                      );
                      const isGrouped = Boolean(
                        previous &&
                        previous.senderId === message.senderId &&
                        sameLocalDay(previous.createdAt, message.createdAt) &&
                        new Date(message.createdAt).getTime() -
                          new Date(previous.createdAt).getTime() <
                          5 * 60_000
                      );
                      const showDay =
                        !previous ||
                        !sameLocalDay(previous.createdAt, message.createdAt);
                      return (
                        <div key={message.id}>
                          {showDay ? (
                            <div className="my-2.5 flex items-center justify-center gap-3">
                              <span className="text-muted-foreground text-[11px] font-medium">
                                {formatDay(message.createdAt)}
                              </span>
                            </div>
                          ) : null}
                          <article
                            data-chat-message-id={message.id}
                            className={`group/message @container relative isolate flex gap-2 rounded-2xl px-[9px] focus-within:z-10 hover:z-10 has-[[data-state=open]]:z-10 ${isGrouped ? "py-0.5" : "mt-1.5 py-1.5"}`}
                          >
                            <span
                              aria-hidden
                              className="den-highlight pointer-events-none absolute inset-0 -z-10 rounded-2xl! opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 group-has-[[data-state=open]]/message:opacity-100 motion-safe:transition-opacity"
                            />
                            {!message.deletedAt ? (
                              <CommunityChatMessageActions
                                onBlocked={() => {
                                  setMessages([]);
                                  setReplyTarget(null);
                                  setPendingDraft(null);
                                  setPinnedMessages([]);
                                  setThreads([]);
                                  setPublicThreadSource(null);
                                  void openWindow().catch(() =>
                                    setLoadError(
                                      "Unable to refresh the conversation."
                                    )
                                  );
                                  void refreshThreads().catch(() =>
                                    setThreadsError(true)
                                  );
                                }}
                                target={user ? message : undefined}
                                canManage={canManage}
                                canSend={canSend}
                                isOwn={user?.id === message.senderId}
                                onCopyLink={() =>
                                  void copyMessageLink(message.id)
                                }
                                onDelete={() => setConfirmDeleteId(message.id)}
                                onEdit={() => {
                                  setEditingMessageId(message.id);
                                  setEditContent(
                                    message.payload?.type === "text"
                                      ? message.payload.content
                                      : ""
                                  );
                                }}
                                onPin={() => void pinMessage(message)}
                                onReact={(emoji) =>
                                  void reactToMessage(message, emoji)
                                }
                                onReply={() => {
                                  setReplyTarget(message);
                                  composerRef.current?.focus();
                                }}
                                onStartThread={
                                  !threadId && !linkedThread
                                    ? () => startPublicThread(message)
                                    : undefined
                                }
                                pinned={message.pinned ?? false}
                              />
                            ) : null}
                            <div
                              className={`flex w-11 shrink-0 justify-center ${isGrouped ? "items-center" : "pt-0.5"}`}
                            >
                              {!isGrouped ? (
                                <UserAvatar
                                  avatarUrl={message.sender.avatarUrl}
                                  className="size-9"
                                  seed={message.sender.username}
                                  size={36}
                                />
                              ) : (
                                <time
                                  className="text-muted-foreground invisible text-[10px] leading-none tabular-nums group-focus-within/message:visible group-hover/message:visible"
                                  dateTime={message.createdAt}
                                >
                                  {formatTime(message.createdAt)}
                                </time>
                              )}
                            </div>
                            <div className="min-w-0 flex-1 pr-[52px] @min-[28rem]:pointer-fine:pr-0">
                              {!isGrouped ? (
                                <div className="mb-0.5 flex min-h-5 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 @min-[28rem]:pointer-fine:pr-44">
                                  <span className="text-foreground text-[13px] font-bold">
                                    {displayName(message.sender)}
                                  </span>
                                  {isCommunityBadgedRole(
                                    message.sender.role
                                  ) ? (
                                    <CommunityRoleBadge
                                      className="h-4 w-12"
                                      communityName={communityName}
                                      roleValue={message.sender.role}
                                    />
                                  ) : null}
                                  <span className="text-muted-foreground hidden text-[10px] sm:inline">
                                    @{message.sender.username}
                                  </span>
                                  <time
                                    className="text-muted-foreground text-[10px]"
                                    dateTime={message.createdAt}
                                  >
                                    {formatTime(message.createdAt)}
                                  </time>
                                  {message.editedAt ? (
                                    <span className="text-muted-foreground text-[10px]">
                                      edited
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                              {message.replyTo ? (
                                <button
                                  className="text-muted-foreground hover:text-foreground mb-1.5 flex max-w-full items-center gap-1.5 text-left text-xs"
                                  onClick={() =>
                                    void jumpToMessage(message.replyTo?.id)
                                  }
                                  type="button"
                                >
                                  <Reply className="size-3 shrink-0" />
                                  <span className="shrink-0 font-semibold">
                                    {message.replyTo.senderName}
                                  </span>
                                  <span className="truncate">
                                    {message.replyTo.deleted
                                      ? "Original message deleted"
                                      : (message.replyTo.content ?? "Message")}
                                  </span>
                                </button>
                              ) : null}
                              {message.pinned ? (
                                <span className="text-muted-foreground mb-1 flex items-center gap-1 text-[10px]">
                                  <Pin className="size-2.5" />
                                  Pinned message
                                </span>
                              ) : null}
                              {message.payload?.type === "text" ? (
                                <div className="text-foreground/90 text-[15px] leading-relaxed break-words whitespace-pre-wrap">
                                  <SharedPostText
                                    content={message.payload.content}
                                  />
                                </div>
                              ) : message.payload &&
                                isStickerMessagePayload(message.payload) ? (
                                <SavableSticker
                                  url={`/api/communities/chat/stickers/${message.id}`}
                                  mediaId={message.payload.sticker.mediaId}
                                  messageId={message.id}
                                  source="community"
                                />
                              ) : message.deletedAt ? (
                                <p className="text-muted-foreground text-[13px] italic">
                                  This message was deleted.
                                </p>
                              ) : null}
                              {message.reactions?.length ? (
                                <div
                                  aria-label="Message reactions"
                                  className="mt-1.5 flex flex-wrap gap-1.5"
                                >
                                  {message.reactions.map((reaction) => (
                                    <button
                                      aria-label={`${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}`}
                                      aria-pressed={reaction.reacted}
                                      className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs transition-all active:scale-95 ${
                                        reaction.reacted
                                          ? "pill-nav-active"
                                          : "btn-3d-surface text-muted-foreground hover:text-foreground font-medium"
                                      }`}
                                      disabled={!canSend}
                                      key={reaction.emoji}
                                      onClick={() =>
                                        void reactToMessage(
                                          message,
                                          reaction.emoji
                                        )
                                      }
                                      type="button"
                                    >
                                      <span className="text-sm leading-none">
                                        {reaction.emoji}
                                      </span>
                                      <span className="leading-none tabular-nums">
                                        {reaction.count}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                              {editingMessageId === message.id ? (
                                <div className="mt-2 grid gap-2">
                                  <Textarea
                                    aria-label="Edit message"
                                    className="min-h-16 text-sm"
                                    maxLength={4000}
                                    onChange={(event) =>
                                      setEditContent(event.target.value)
                                    }
                                    value={editContent}
                                  />
                                  <div className="flex gap-2">
                                    <Button
                                      className="h-7 rounded-full px-3 text-xs"
                                      disabled={
                                        savingMessage || !editContent.trim()
                                      }
                                      onClick={() =>
                                        void saveMessageEdit(message)
                                      }
                                      variant="premium"
                                    >
                                      {savingMessage ? "Saving…" : "Save edit"}
                                    </Button>
                                    <Button
                                      className="h-7 rounded-full px-3 text-xs"
                                      onClick={() => {
                                        setEditingMessageId(null);
                                        setEditContent("");
                                      }}
                                      variant="ghost"
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                </div>
                              ) : null}
                              {confirmDeleteId === message.id ? (
                                <div
                                  className="surface-3d mt-2 flex flex-wrap items-center gap-2 rounded-xl! p-2"
                                  role="alert"
                                >
                                  <span className="text-foreground text-xs">
                                    Delete this message? A placeholder will
                                    remain.
                                  </span>
                                  <Button
                                    className="text-destructive h-8 rounded-full px-3 text-xs"
                                    disabled={savingMessage}
                                    onClick={() => void removeMessage(message)}
                                    variant="ghost"
                                  >
                                    Delete
                                  </Button>
                                  <Button
                                    className="h-8 rounded-full px-3 text-xs"
                                    onClick={() => setConfirmDeleteId(null)}
                                    variant="ghost"
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              ) : null}
                              {!threadId && linkedThread ? (
                                <Link
                                  className="chip-3d mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-[var(--community-accent-resolved)]"
                                  href={`/a/${slug}/chat/${channelId}/threads/${linkedThread.room.id}`}
                                  prefetch={false}
                                  onNavigate={(event) => {
                                    event.preventDefault();
                                    navigateCommunityChat(
                                      `/a/${slug}/chat/${channelId}/threads/${linkedThread.room.id}`
                                    );
                                  }}
                                >
                                  <MessageCircle className="size-3.5" />
                                  {linkedThread.room.name} ·{" "}
                                  {linkedThread.room.nextSequence} replies
                                </Link>
                              ) : null}
                            </div>
                          </article>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              {!atLatest ? (
                <div className="pointer-events-none absolute bottom-24 left-1/2 z-10 -translate-x-1/2">
                  <Button
                    className="pointer-events-auto h-9 gap-2 rounded-full px-4 shadow-md"
                    onClick={() => void jumpToMessage()}
                    variant="premium"
                  >
                    <ArrowDown className="size-4" />
                    {hasNewActivity
                      ? "New messages · Jump to latest"
                      : "Jump to latest"}
                  </Button>
                </div>
              ) : null}
              {(pendingDraft || pendingSticker) &&
              !messages.some(
                (message) =>
                  message.senderId === user?.id &&
                  message.clientId ===
                    (pendingSticker ?? pendingDraft?.clientId)
              ) ? (
                <output className="surface-3d mx-3 mb-2 max-w-[78%] shrink-0 self-end rounded-2xl px-3 py-2 sm:mx-5">
                  <span className="text-foreground line-clamp-4 break-words whitespace-pre-wrap">
                    {pendingSticker ? "Sticker" : pendingDraft?.content}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {sending ? "Sending…" : "Failed to send"}
                  </span>
                </output>
              ) : null}
              {callToChat}
              {canSend ? (
                <form
                  className="surface-3d has-[textarea:focus-visible]:ring-primary/30 mx-3 mb-[max(0.5rem,env(safe-area-inset-bottom))] shrink-0 rounded-3xl! p-2 has-[textarea:focus-visible]:ring-2 sm:mx-5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                  }}
                >
                  {replyTarget ? (
                    <div className="border-border/60 mb-2 flex items-center gap-2 border-b px-2 pb-2">
                      <Reply className="size-3.5 shrink-0 text-[var(--community-accent-resolved)]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold">
                          Replying to {displayName(replyTarget.sender)}
                        </p>
                        <p className="text-muted-foreground truncate text-xs">
                          {replyTarget.payload?.type === "text"
                            ? replyTarget.payload.content
                            : "Message"}
                        </p>
                      </div>
                      <Button
                        aria-label="Cancel reply"
                        className="size-8 shrink-0 rounded-full"
                        onClick={() => {
                          setReplyTarget(null);
                        }}
                        size="icon"
                        type="button"
                        variant="ghost"
                      >
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  ) : null}
                  {stickerPickerOpen ? (
                    <div
                      aria-label="Community sticker keyboard"
                      className="border-border/60 mb-2 h-[min(48dvh,380px)] overflow-hidden border-b p-1 pb-3"
                    >
                      <StickerPicker
                        key={`${user?.id}:${room?.id}`}
                        canCreate
                        disabled={sending}
                        conversationId={room?.id ?? ""}
                        onSend={() => Promise.resolve(false)}
                        onSelectSticker={sendSticker}
                        replyTarget={null}
                      />
                    </div>
                  ) : null}
                  <div className="flex items-end gap-2">
                    <button
                      className={`${stickerPickerOpen ? "btn-3d [&>svg]:stroke-[2.5]" : "icon-btn-3d"} focus-visible:ring-ring inline-grid size-11 shrink-0 place-items-center rounded-full focus-visible:ring-2 active:scale-95`}
                      aria-label="Open stickers and GIFs"
                      aria-expanded={stickerPickerOpen}
                      type="button"
                      onClick={() => setStickerPickerOpen((value) => !value)}
                    >
                      <Smile aria-hidden className="size-5" />
                    </button>
                    <Textarea
                      rows={1}
                      aria-label={`Message ${channelName}`}
                      className="max-h-36 min-h-11 resize-none border-0 bg-transparent! px-0 py-2.5 text-base leading-6 shadow-none! outline-none! focus-visible:ring-0!"
                      maxLength={4000}
                      ref={composerRef}
                      onChange={(event) => setContent(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void send();
                        }
                      }}
                      placeholder={
                        threadId ? "Reply to thread…" : `Message ${channelName}`
                      }
                      value={content}
                    />
                    <span className="sr-only">
                      Enter to send. Shift + Enter for a new line.
                    </span>
                    <Button
                      aria-label="Send message"
                      className="grid! size-11! shrink-0 place-items-center rounded-full! p-0!"
                      disabled={
                        !content.trim() || sending || Boolean(pendingDraft)
                      }
                      size="sm"
                      type="submit"
                      variant="premium"
                    >
                      <span className="sr-only">
                        {sending ? "Sending…" : "Send"}
                      </span>
                      <Send aria-hidden className="size-5!" />
                    </Button>
                  </div>
                  {sendError ? (
                    <div className="bg-destructive/5 mt-2 flex items-center justify-between rounded-lg px-2.5 py-2 text-xs">
                      <span className="text-destructive">{sendError}</span>
                      <Button
                        className="h-7 px-2 text-xs"
                        disabled={sending}
                        onClick={() => void send(true)}
                        type="button"
                        variant="ghost"
                      >
                        Retry
                      </Button>
                      <Button
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setPendingDraft(null);
                          setSendError(null);
                        }}
                        type="button"
                        variant="ghost"
                      >
                        Discard
                      </Button>
                    </div>
                  ) : null}
                </form>
              ) : null}
            </>
          )}
        </div>
        <aside
          id="community-chat-details"
          aria-label={toolsOpen ? "Conversation details" : "Community members"}
          className={`bg-background border-border/60 min-h-0 shrink-0 flex-col border-l ${toolsOpen ? "flex w-full xl:w-84" : "hidden w-64 xl:flex"}`}
        >
          {toolsOpen ? (
            <CommunityChatDetails
              canReviewRequests={canManage && canReviewRequests}
              key={room?.id}
              community={community}
              closeRef={closeDetailsRef}
              channelName={channelName}
              thread={Boolean(threadId)}
              topic={room?.topic}
              onClose={() => setToolsOpen(false)}
              onPins={() => {
                setToolsOpen(false);
                setPinsOpen(true);
                void loadPins();
              }}
              onPrivateThread={
                !threadId && canSend
                  ? () => {
                      setToolsOpen(false);
                      setPrivateThreadOpen(true);
                      setActionError(null);
                    }
                  : undefined
              }
              management={
                canManage && room?.kind === "CHANNEL" ? (
                  <CommunityChannelSettings
                    key={room.id}
                    onClose={() => setToolsOpen(false)}
                    canArchive={channels.length > 1}
                    onUpdated={async (updated) => {
                      await updateChannel(updated);
                      setRoom(updated);
                      if (updated.archived) {
                        router.push(`/a/${slug}/chat`);
                      }
                    }}
                    room={room}
                    slug={slug}
                  />
                ) : null
              }
            >
              {ThreadDevices &&
              !accessRevoked &&
              user?.id &&
              room?.kind === "THREAD" &&
              room.id === threadId &&
              room.visibility === "PRIVATE" &&
              permissions?.isMember ? (
                <PrivateThreadDelivery room={room.id} actor={user.id} />
              ) : null}
              {threadId && permissions?.isMember ? (
                <Button
                  className="min-h-10 justify-center rounded-full px-3 text-sm!"
                  disabled={savingThreadPreference}
                  onClick={updateThreadFollowing}
                  variant={followingThread ? "premium-neutral" : "premium"}
                >
                  {followingThread ? "Following" : "Follow thread"}
                </Button>
              ) : null}
              {room?.channelType === "ANNOUNCEMENT" ? (
                <p className="text-muted-foreground px-3 text-sm">
                  Only community staff can post announcements here.
                </p>
              ) : null}
            </CommunityChatDetails>
          ) : (
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              <CommunityPeople
                rail
                canModerate={canManage}
                communityId={communityId}
                slug={slug}
              />
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
