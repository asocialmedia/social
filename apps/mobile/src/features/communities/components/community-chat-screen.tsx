import type {
  CommunityChatChange,
  CommunityChatMessage,
  CommunityChatRoom,
  CommunityChatThreadSummary,
} from "@asm/messages";
// oxlint-disable no-nested-ternary, unicorn/no-nested-ternary, no-negated-condition, unicorn/no-negated-condition, no-void, no-await-in-loop, unicorn/no-array-sort, unicorn/no-array-reverse, unicorn/prefer-spread -- Compact mobile state branches keep the narrow composer readable; detached handlers surface errors in the screen; SSE change actions apply sequentially in arrival order. sort/reverse run on fresh copies (spread/filter/slice first): the device Hermes predates ES2023 toSorted/toReversed (TypeError on device), so the mutating forms on copies are the compatible spelling.
import { mergeCommunityChatTimeline } from "@asm/messages";
import * as Clipboard from "expo-clipboard";
import { randomUUID } from "expo-crypto";
import type { Href } from "expo-router";
import {
  Redirect,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { fetch as streamingFetch } from "expo/fetch";
import {
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  PanelLeft,
  MoreHorizontal,
  Reply,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  FlatList,
  ScrollView,
  KeyboardAvoidingView,
  useWindowDimensions,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { FlatListProps, TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { StatusActionButton } from "@/components/feedback/status-action-button";
import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { premiumInput } from "@/components/surface/recipes";
import { SidebarReveal } from "@/components/surface/sidebar-reveal";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { CommunitySidebarPlaceholder } from "@/features/communities/components/community-sidebar-placeholder";
import { resolveCommunityAccentColor } from "@/features/communities/lib/community-accents";
import { PrivateThreadDevices } from "@/features/messages/components/private-devices";
import { boundedChatRead } from "@/features/messages/lib/lifecycle-recovery";
import { useMessageTextDraft } from "@/features/messages/state/message-text-draft";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { readSseStream } from "@/lib/network/sse-stream";
import { useAppTheme } from "@/theme";

import { fetchCommunityDetail } from "../lib/communities-api";
import type { CommunityDetail } from "../lib/communities-api";
import {
  CommunityChatApiError,
  advanceCommunityChatRead,
  fetchCommunityChatChannels,
  fetchCommunityChatChanges,
  replayCommunityChatChanges,
  fetchCommunityChatMessage,
  fetchCommunityChatMessages,
  fetchCommunityChatThreads,
  fetchCommunityChatPins,
  mutateCommunityChatMessage,
  updateCommunityChatPin,
  createCommunityChatPublicThread,
  sendCommunityChatMessage,
  updateCommunityChatReaction,
} from "../lib/community-chat-api";
import type { CommunityChatChannelsResponse } from "../lib/community-chat-api";
import {
  classifyCommunityChatChange,
  isStaleCommunityChatChange,
} from "../lib/community-chat-events";
import { communityChatUiEnabled } from "../lib/community-chat-features";
import { chatGroup } from "../lib/community-chat-groups";
import { stabilizeCommunityChatRows } from "../lib/community-chat-row-identity";
import { shouldSnapTimelineToLatest } from "../lib/community-chat-timeline-gate";
import { canReviewCommunityRequests } from "../lib/community-requests-api";
import {
  defaultCommunityChatChannel,
  rememberCommunityChatHref,
} from "../lib/community-section-links";
import { chatRosterAccess } from "../lib/roster-policy";
import { useCommunityMembership } from "../state/use-community-membership";
import { useCommunityNavigation } from "../state/use-community-navigation";
import { CommunityAboutCard } from "./community-about-card";
import { CommunityAvatar } from "./community-avatar";
import { CommunityChannelSettings } from "./community-channel-settings";
import { CommunityChatComposer } from "./community-chat-composer";
import { CommunityChatDetails } from "./community-chat-details";
import CommunityChatLoading, {
  CommunityChatRowsSkeleton,
} from "./community-chat-loading";
import CommunityChatMessageActions from "./community-chat-message-actions";
import CommunityChatMessageRow from "./community-chat-message-row";
import { CommunityJoinButton } from "./community-join-button";
import { CommunityNavigationDrawer } from "./community-navigation-drawer";
import { CommunityPrivateThreadDialog } from "./community-private-thread-dialog";
import { CommunityRosterCard } from "./community-roster-card";
import { CommunityRules } from "./community-settings";
import { CommunityThreadFollowButton } from "./community-thread-follow-button";

// oxlint-disable react/todo -- The current React Compiler lint cannot lower the async try/catch/finally blocks used for visible request and retry states.
// oxlint-disable react/set-state-in-effect -- Route activation starts a fetch and resets the loading/error state for that screen.

const HISTORY_LIMIT = 50;
const CHAT_RECONCILE_MS = 30_000;
const CHAT_VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 50,
  minimumViewTime: 300,
};

function userLabel(message: CommunityChatMessage): string {
  return message.sender.displayName.trim() || message.sender.username;
}

// Typed object hrefs let expo-router encode each segment and keep the
// route table checked when the generated route types change.
function chatUrl(slug: string, channelId: string): Href {
  return {
    params: { "channel-id": channelId, slug },
    pathname: "/a/[slug]/chat/[channel-id]",
  };
}

function threadUrl(slug: string, channelId: string, threadId: string): Href {
  return {
    params: { "channel-id": channelId, slug, "thread-id": threadId },
    pathname: "/a/[slug]/chat/[channel-id]/threads/[thread-id]",
  };
}

function communityChatUrl(slug: string, roomId: string, suffix = ""): string {
  return `/api/communities/${encodeURIComponent(slug)}/chat/rooms/${encodeURIComponent(roomId)}${suffix}`;
}

export function CommunityChatChannelsScreen() {
  const { user } = useSessionContext();
  if (!communityChatUiEnabled) {
    return <Redirect href="/" />;
  }
  return <CommunityChatChannelsContent key={user?.id ?? "guest"} />;
}

function CommunityChatChannelsContent() {
  const params = useLocalSearchParams<{ slug?: string | string[] }>();
  const slug =
    (Array.isArray(params.slug) ? params.slug[0] : params.slug) ?? "";
  const { theme } = useAppTheme();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    slug: string;
    channelId?: string;
    error?: string;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const open = async () => {
      try {
        const cookie = await authClient.getCookie();
        const { channels } = await fetchCommunityChatChannels(slug, {
          apiBase: getApiBaseUrl(),
          cookie,
        });
        const room = defaultCommunityChatChannel(channels);
        if (active) {
          setResult({ slug, channelId: room?.id });
        }
      } catch (error) {
        if (active) {
          setResult({
            slug,
            error:
              error instanceof CommunityChatApiError
                ? error.message
                : "Couldn't open community chat",
          });
        }
      }
    };
    void open();
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- retry issues a new channel request
  }, [slug, attempt]);
  if (result?.slug !== slug) {
    return <CommunityChatLoading />;
  }
  if (result.channelId) {
    return <Redirect href={chatUrl(slug, result.channelId)} />;
  }
  return (
    <View
      style={[
        styles.root,
        styles.state,
        { backgroundColor: theme.containerBg },
      ]}
    >
      <Text style={[styles.stateTitle, { color: theme.inputText }]}>
        {result.error ?? "No channels yet"}
      </Text>
      {result.error ? (
        <StatusActionButton
          label="Try again"
          onPress={() => {
            setResult(null);
            setAttempt((value) => value + 1);
          }}
        />
      ) : null}
      <ReturnToPosts slug={slug} />
    </View>
  );
}

function ChatJoinPrompt({
  slug,
  onJoined,
}: {
  slug: string;
  onJoined: () => Promise<void>;
}) {
  const { theme } = useAppTheme();
  const membership = useCommunityMembership({
    slug,
    isLoggedIn: true,
    initialMembership: null,
  });
  const status = membership.membership?.status;
  useEffect(() => {
    if (status === "ACTIVE") {
      void onJoined();
    }
  }, [status, onJoined]);
  return (
    <View className="flex-row flex-wrap items-center gap-3">
      <View className="min-w-36 flex-1">
        <Text
          className="font-sofiaProSoftBold text-sm"
          style={{ color: theme.inputText }}
        >
          Join the conversation
        </Text>
        <Text
          className="font-sofiaProSoft text-xs"
          style={{ color: theme.dividerText }}
        >
          {status === "PENDING"
            ? "Your membership request is awaiting approval."
            : "Become a member to write in this community."}
        </Text>
      </View>
      {!status ? (
        <CommunityJoinButton
          membershipState={membership}
          isLoggedIn
          onRequireLogin={() => membership.requireLogin()}
        />
      ) : null}
    </View>
  );
}

function ThreadOrigin({ message }: { message: CommunityChatMessage }) {
  const { theme } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  return (
    <View
      className="border-b px-4"
      style={{ borderBottomColor: theme.cardBorder }}
    >
      <Pressable
        className="min-h-11 flex-row items-center justify-between gap-3"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((current) => !current)}
      >
        <Text
          className="font-sofiaProSoft min-w-0 flex-1 text-xs"
          style={{ color: theme.dividerText }}
        >
          Thread started by {userLabel(message)}
        </Text>
        <ChevronDown
          color={theme.dividerText}
          size={16}
          style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
        />
      </Pressable>
      {expanded ? (
        <ScrollView
          style={{ maxHeight: 96, marginBottom: 8 }}
          showsVerticalScrollIndicator={false}
        >
          <Text
            className="font-sofiaProSoft text-sm"
            style={{ color: theme.inputText }}
          >
            {message.payload?.type === "text"
              ? message.payload.content
              : "The original message was deleted. Replies remain in this thread."}
          </Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

function ReturnToPosts({ slug }: { slug: string }) {
  const { user } = useSessionContext();
  const switchSection = useCommunityNavigation(slug, user?.id);
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => switchSection()}
      style={styles.actionRow}
    >
      <Text style={{ color: theme.inputText }}>Back to posts</Text>
    </Pressable>
  );
}

export function CommunityChatScreen() {
  const { user } = useSessionContext();
  const params = useLocalSearchParams();
  if (!communityChatUiEnabled) {
    return <Redirect href="/" />;
  }
  return (
    <CommunityChatTimelineScreen
      key={JSON.stringify([
        user?.id,
        params.slug,
        params["channel-id"],
        params["thread-id"],
      ])}
    />
  );
}

function CommunityChatTimelineScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    "channel-id"?: string | string[];
    "thread-id"?: string | string[];
    message?: string | string[];
    slug?: string | string[];
  }>();
  const slug =
    (Array.isArray(params.slug) ? params.slug[0] : params.slug) ?? "";
  const routeChannelId = params["channel-id"];
  const channelId =
    (Array.isArray(routeChannelId) ? routeChannelId[0] : routeChannelId) ?? "";
  const routeThreadId = params["thread-id"];
  const threadId =
    (Array.isArray(routeThreadId) ? routeThreadId[0] : routeThreadId) ?? null;
  const roomId = threadId ?? channelId;
  const anchorId =
    (Array.isArray(params.message) ? params.message[0] : params.message) ??
    null;
  const apiBase = getApiBaseUrl();
  const insets = useSafeAreaInsets();
  const { isDark, theme } = useAppTheme();
  const { user, refresh: refreshSession } = useSessionContext();
  const switchSection = useCommunityNavigation(slug, user?.id);
  const [detail, setDetail] = useState<CommunityDetail | null>(null);
  const rosterAccess = detail
    ? chatRosterAccess(detail.community.type, detail.membership)
    : null;
  const [channels, setChannels] = useState<CommunityChatRoom[]>([]);
  const [room, setRoom] = useState<CommunityChatRoom | null>(null);
  const [threads, setThreads] = useState<CommunityChatThreadSummary[]>([]);
  const [messages, setMessages] = useState<CommunityChatMessage[]>([]);
  const [permissions, setPermissions] = useState<
    CommunityChatChannelsResponse["permissions"] | null
  >(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Reply and pin jumps can open another history window for the same room.
  const draftKey = JSON.stringify(["community-chat", user?.id, slug, roomId]);
  // Explicit send state machine (audit S1-2): send no-ops unless idle or
  // failed. A single boolean let two rapid Enter presses race past the guard
  // before setSending(true) committed; the union plus its ref mirror make the
  // transition atomic with the in-flight clientId.
  type CommunityChatSendState =
    | { kind: "failed"; clientId: string; error: string }
    | { kind: "idle" }
    | { kind: "sending"; clientId: string };
  const [sendState, setSendState] = useState<CommunityChatSendState>({
    kind: "idle",
  });
  const sendStateRef = useRef<CommunityChatSendState>({ kind: "idle" });
  const [pending, setPending] = useState<
    Parameters<typeof sendCommunityChatMessage>[2] | null
  >(null);
  const clearSubmission = useCallback(() => {
    sendStateRef.current = { kind: "idle" };
    setSendState({ kind: "idle" });
    setPending(null);
  }, []);
  const [actionError, setActionError] = useState<string | null>(null);
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { width } = useWindowDimensions();
  const showDetails =
    detailsOpen && !loadError && !accessRevoked && Boolean(detail && room);
  useFocusEffect(
    useCallback(() => {
      if (!showDetails) {
        return;
      }
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          setDetailsOpen(false);
          return true;
        }
      );
      return () => subscription.remove();
    }, [showDetails])
  );
  const [privateThreadOpen, setPrivateThreadOpen] = useState(false);
  const [atLatest, setAtLatest] = useState(true);
  const atLatestRef = useRef(true);
  const windowAtLiveTail = useRef(true);
  // Last scroll position for the pin-to-latest gate: a content size change
  // that lands while the reader is scrolled up must not yank them back to
  // the bottom.
  const lastOffsetY = useRef(0);
  const lastScrollAtMs = useRef(0);
  const draggingRef = useRef(false);
  const [newActivity, setNewActivity] = useState(false);
  const [replyTarget, setReplyTarget] = useState<CommunityChatMessage | null>(
    null
  );
  const [actionMessage, setActionMessage] =
    useState<CommunityChatMessage | null>(null);
  const [threadSource, setThreadSource] = useState<CommunityChatMessage | null>(
    null
  );
  const [messageActionMode, setMessageActionMode] = useState<
    "DELETE" | "EDIT" | null
  >(null);
  const [editContent, setEditContent] = useState("");
  const [mutatingMessage, setMutatingMessage] = useState(false);
  const [pins, setPins] = useState<CommunityChatMessage[] | null>(null);
  const [loadingPins, setLoadingPins] = useState(false);
  const [threadName, setThreadName] = useState("");
  const [creatingThread, setCreatingThread] = useState(false);
  const threadRequestId = useRef<string | null>(null);
  const landedAnchor = useRef<string | null>(null);
  const communityAccent = resolveCommunityAccentColor(
    detail?.community.accentColor,
    isDark
  );
  const listRef = useRef<FlatList<CommunityChatMessage>>(null);
  const composerRef = useRef<TextInputInstance>(null);
  const latestSequence = useRef("0");
  const latestChangeSequence = useRef("0");
  const paging = useRef(false);
  // Room generation: loadPage bumps this when it starts for a room, so a
  // late recovery/loadOlder/send settle from the previous room drops
  // instead of merging old messages into the new room's timeline.
  const roomGenRef = useRef(0);
  const roomReady = room !== null;

  const options = useCallback(
    async () => ({
      apiBase,
      cookie:
        (await boundedChatRead(() => authClient.getCookie())) ?? undefined,
    }),
    [apiBase]
  );

  const readContext = useRef({ canRead: false, options, roomId, slug });
  const screenFocused = useRef(false);
  const readSequence = useRef("0");
  const viewedSequence = useRef("0");
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    readContext.current = {
      canRead: permissions?.isMember ?? false,
      options,
      roomId,
      slug,
    };
  }, [options, permissions?.isMember, roomId, slug]);
  useFocusEffect(
    useCallback(() => {
      screenFocused.current = true;
      return () => {
        screenFocused.current = false;
        if (readTimer.current) {
          clearTimeout(readTimer.current);
        }
        readTimer.current = null;
      };
    }, [])
  );
  const onViewableMessagesChanged = useCallback<
    NonNullable<FlatListProps<CommunityChatMessage>["onViewableItemsChanged"]>
  >(({ viewableItems }) => {
    if (
      !screenFocused.current ||
      AppState.currentState !== "active" ||
      !readContext.current.canRead
    ) {
      return;
    }
    for (const token of viewableItems) {
      if (
        token.isViewable &&
        BigInt(token.item.sequence) > BigInt(viewedSequence.current)
      ) {
        viewedSequence.current = token.item.sequence;
      }
    }
    if (
      readTimer.current ||
      BigInt(viewedSequence.current) <= BigInt(readSequence.current)
    ) {
      return;
    }
    readTimer.current = setTimeout(async () => {
      readTimer.current = null;
      if (
        !screenFocused.current ||
        AppState.currentState !== "active" ||
        !readContext.current.canRead
      ) {
        return;
      }
      const context = readContext.current;
      try {
        const result = await advanceCommunityChatRead(
          context.slug,
          context.roomId,
          viewedSequence.current,
          await context.options()
        );
        readSequence.current = result.readSequence;
      } catch {
        // A later visible-message update retries this private watermark.
      }
    }, 1000);
  }, []);

  const viewerId = user?.id;
  const mergeMessages = useCallback(
    (incoming: CommunityChatMessage[], edge?: "newer" | "older") => {
      if (incoming.length === 0) {
        return;
      }
      const submission = sendStateRef.current;
      if (
        submission.kind !== "idle" &&
        viewerId &&
        incoming.some(
          (message) =>
            message.senderId === viewerId &&
            message.clientId === submission.clientId
        )
      ) {
        clearSubmission();
      }
      for (const message of incoming) {
        if (BigInt(message.sequence) > BigInt(latestSequence.current)) {
          latestSequence.current = message.sequence;
          if (!atLatestRef.current) {
            setNewActivity(true);
          }
        }
      }
      setMessages((current) => {
        const window = mergeCommunityChatTimeline(current, incoming, {
          edge: edge ?? (atLatestRef.current ? "newer" : "older"),
        });
        if (window.trimmedBefore) {
          setHasOlder(true);
        }
        if (window.trimmedAfter) {
          windowAtLiveTail.current = false;
          setNewActivity(true);
        }
        // Reuses row objects that render identically so a merge that changed
        // one row does not re-render the whole transcript.
        return stabilizeCommunityChatRows(
          current,
          window.messages.slice().reverse()
        );
      });
    },
    [clearSubmission, viewerId]
  );

  const loadPage = useCallback(async () => {
    if (!slug || !channelId) {
      return;
    }
    // Owns the room from here: any in-flight loader for the previous room
    // is stale the moment this starts, even before its response lands.
    roomGenRef.current += 1;
    const generation = roomGenRef.current;
    setLoading(true);
    setAccessRevoked(false);
    setRoom(null);
    setPermissions(null);
    setLoadError(null);
    setMessages([]);
    setReplyTarget(null);
    clearSubmission();
    latestSequence.current = "0";
    latestChangeSequence.current = "0";
    try {
      const requestOptions = await options();
      const history = fetchCommunityChatMessages(
        slug,
        roomId,
        { around: anchorId ?? undefined, limit: HISTORY_LIMIT },
        requestOptions
      );
      const loadPanel = async <T,>(
        request: Promise<T>,
        apply: (result: T) => void,
        label: string
      ) => {
        try {
          const result = await request;
          if (roomGenRef.current === generation) {
            apply(result);
          }
        } catch {
          if (roomGenRef.current === generation) {
            setActionError(
              `Couldn't load ${label}. Reopen the channel to retry.`
            );
          }
        }
      };
      void loadPanel(
        fetchCommunityDetail(slug, requestOptions),
        setDetail,
        "community details"
      );
      void loadPanel(
        fetchCommunityChatChannels(slug, requestOptions),
        (result) => setChannels(result.channels),
        "channels"
      );
      void loadPanel(
        fetchCommunityChatThreads(slug, channelId, requestOptions),
        (result) => setThreads(result.threads),
        "threads"
      );
      const page = await history;
      if (
        threadId
          ? page.room.parentRoomId !== channelId
          : page.room.id !== channelId
      ) {
        throw new Error("This conversation is not available");
      }
      if (roomGenRef.current !== generation) {
        return;
      }
      setPermissions(page.permissions);
      setRoom(page.room);
      setMessages(
        stabilizeCommunityChatRows([], [...page.messages].slice().reverse())
      );
      setHasOlder(page.nextBeforeSequence !== null);
      latestSequence.current = page.room.nextSequence;
      latestChangeSequence.current = page.room.changeSequence;
      atLatestRef.current = !anchorId;
      windowAtLiveTail.current =
        !anchorId || page.messages.at(-1)?.sequence === page.room.nextSequence;
      setAtLatest(!anchorId);
      setNewActivity(
        Boolean(
          anchorId && page.messages.at(-1)?.sequence !== page.room.nextSequence
        )
      );
    } catch (error) {
      if (roomGenRef.current !== generation) {
        return;
      }
      roomGenRef.current += 1;
      setLoading(false);
      setLoadError(
        error instanceof Error
          ? error.message
          : "Couldn't open this conversation"
      );
    } finally {
      if (roomGenRef.current === generation) {
        setLoading(false);
      }
    }
  }, [anchorId, channelId, clearSubmission, options, roomId, slug, threadId]);

  // Remember this channel as the community's last-visited chat destination so
  // the Posts tab's Chat button deep-links back here, mirroring web's
  // rememberSection on every chat view (community-page.tsx). A thread view
  // remembers its parent channel, like web's communityChatLocation.
  useEffect(() => {
    if (slug && channelId) {
      rememberCommunityChatHref(user?.id, slug, `/a/${slug}/chat/${channelId}`);
    }
  }, [channelId, slug, user?.id]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Load the selected room when its route becomes active.
    void loadPage();
  }, [loadPage]);
  const loadOlder = useCallback(async () => {
    const oldest = messages.at(-1);
    if (!oldest || !hasOlder || paging.current) {
      return;
    }
    paging.current = true;
    setLoadingOlder(true);
    const generation = roomGenRef.current;
    try {
      const page = await fetchCommunityChatMessages(
        slug,
        roomId,
        { before: oldest.sequence, limit: HISTORY_LIMIT },
        await options()
      );
      if (roomGenRef.current !== generation) {
        return;
      }
      setHasOlder(page.nextBeforeSequence !== null);
      mergeMessages(page.messages, "older");
    } catch (error) {
      if (roomGenRef.current !== generation) {
        return;
      }
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn't load earlier messages"
      );
    } finally {
      paging.current = false;
      setLoadingOlder(false);
    }
  }, [hasOlder, mergeMessages, messages, options, roomId, slug]);

  useFocusEffect(
    useCallback(() => {
      if (loading || !roomReady) {
        return;
      }
      const controller = new AbortController();
      const generation = roomGenRef.current;
      const active = () =>
        !controller.signal.aborted && roomGenRef.current === generation;
      const revoke = () => {
        if (!active()) {
          return;
        }
        roomGenRef.current += 1;
        useMessageTextDraft.getState().clear(draftKey);
        setAccessRevoked(true);
        setMessages([]);
        setThreads([]);
        clearSubmission();
        setReplyTarget(null);
        setActionMessage(null);
        setDetailsOpen(false);
        setPrivateThreadOpen(false);
        setChannelsOpen(false);
        setMessageActionMode(null);
        setEditContent("");
        setPins(null);
        setThreadSource(null);
        setThreadName("");
        setRoom(null);
        setPermissions(null);
        setChannels([]);
        controller.abort();
        setLoadError("Your access to this conversation changed.");
      };
      let recovery: Promise<void> | undefined;
      const refreshThreads = async () => {
        try {
          const result = await fetchCommunityChatThreads(
            slug,
            channelId,
            await options()
          );
          if (active()) {
            setThreads(result.threads);
          }
        } catch {
          if (active()) {
            setActionError(
              "Couldn't refresh channel threads. Please try again."
            );
          }
        }
      };
      const recover = () => {
        recovery ??= (async () => {
          try {
            const requestOptions = await options();
            await replayCommunityChatChanges({
              cursor: () => latestChangeSequence.current,
              fetchPage: (after) =>
                fetchCommunityChatChanges(slug, roomId, after, requestOptions),
              isActive: active,
              apply: (page) => {
                if (page.permissions) {
                  setPermissions(page.permissions);
                }
                if (page.room) {
                  setRoom(page.room);
                }
                mergeMessages(
                  page.changes.flatMap((change) =>
                    change.message ? [change.message] : []
                  )
                );
                if (
                  page.changes.some(
                    (change) =>
                      change.kind === "thread.created" ||
                      change.kind === "thread.updated"
                  )
                ) {
                  void refreshThreads();
                }
                if (
                  BigInt(page.nextChangeSequence) >
                  BigInt(latestChangeSequence.current)
                ) {
                  latestChangeSequence.current = page.nextChangeSequence;
                }
              },
            });
          } catch (error) {
            if (
              error instanceof CommunityChatApiError &&
              (error.status === 403 || error.status === 404)
            ) {
              revoke();
            } else if (active()) {
              setActionError("Reconnecting to this conversation…");
            }
          } finally {
            recovery = undefined;
          }
        })();
        return recovery;
      };
      const connect = async () => {
        try {
          await readSseStream({
            baseFetch: streamingFetch,
            eventName: ["change", "reset", "access-revoked"],
            // Live credentials per attempt: the old code snapshotted the
            // cookie at focus time, so every backoff retry after a rotation
            // replayed the stale credential until the stream died.
            getCookie: () =>
              boundedChatRead(() => authClient.getCookie(), controller.signal),
            onStatusChange: (status) => {
              if (!controller.signal.aborted && status !== "connecting") {
                setReconnecting(status === "reconnecting");
              }
            },
            onEvent: (event, data) => {
              if (event === "access-revoked") {
                revoke();
                return;
              }
              if (!active()) {
                return;
              }
              if (event === "reset") {
                // Replay is coalesced. Keep reading the stream so revocation can cancel it.
                void recover();
                return;
              }
              if (event !== "change") {
                return;
              }
              const change = data as CommunityChatChange;
              if (
                isStaleCommunityChatChange(change, latestChangeSequence.current)
              ) {
                return;
              }
              // The durable change log fills any gap before this stream cursor advances.
              if (
                BigInt(change.changeSequence) !==
                BigInt(latestChangeSequence.current) + 1n
              ) {
                void recover();
                return;
              }
              for (const action of classifyCommunityChatChange(change)) {
                if (action.kind === "refresh-threads") {
                  void refreshThreads();
                } else if (action.kind === "merge") {
                  mergeMessages([action.message]);
                } else if (
                  action.kind === "reload" ||
                  action.kind === "refresh-message"
                ) {
                  void recover();
                  return;
                }
              }
              latestChangeSequence.current = change.changeSequence;
            },
            onUnauthorized: async () => {
              const result = await boundedChatRead(
                refreshSession,
                controller.signal
              ).catch(() => null);
              return !controller.signal.aborted && result?.status !== "expired";
            },
            signal: controller.signal,
            url: () =>
              `${apiBase}${communityChatUrl(slug, roomId, `/events?after=${encodeURIComponent(latestChangeSequence.current)}`)}`,
          });
        } catch {
          if (!controller.signal.aborted) {
            setActionError(
              "Live updates are reconnecting. Your messages are still here."
            );
          }
        }
      };
      // oxlint-disable-next-line no-void -- Focus effect starts the cancellable event stream.
      void connect();
      const timer = setInterval(async () => {
        // Android keeps JS timers alive in the background; the focus and
        // foreground effects already catch up when the app returns.
        if (AppState.currentState !== "active") {
          return;
        }
        await recover();
      }, CHAT_RECONCILE_MS);
      return () => {
        clearInterval(timer);
        controller.abort();
      };
    }, [
      apiBase,
      channelId,
      clearSubmission,
      draftKey,
      loading,
      mergeMessages,
      options,
      refreshSession,
      roomId,
      roomReady,
      setChannelsOpen,
      slug,
    ])
  );

  useEffect(() => {
    if (loading || !anchorId || landedAnchor.current === anchorId) {
      return;
    }
    const index = messages.findIndex((message) => message.id === anchorId);
    if (index === -1) {
      return;
    }
    landedAnchor.current = anchorId;
    requestAnimationFrame(() =>
      listRef.current?.scrollToIndex({
        animated: false,
        index,
        viewPosition: 0.5,
      })
    );
  }, [anchorId, loading, messages]);

  const jumpToLatest = useCallback(async () => {
    const generation = roomGenRef.current;
    try {
      const page = await fetchCommunityChatMessages(
        slug,
        roomId,
        { limit: HISTORY_LIMIT },
        await options()
      );
      if (roomGenRef.current !== generation) {
        return;
      }
      atLatestRef.current = true;
      windowAtLiveTail.current = true;
      setAtLatest(true);
      setNewActivity(false);
      setMessages((current) =>
        stabilizeCommunityChatRows(current, page.messages.slice().reverse())
      );
      setHasOlder(page.nextBeforeSequence !== null);
      latestSequence.current = page.room.nextSequence;
      latestChangeSequence.current = page.room.changeSequence;
      requestAnimationFrame(() =>
        listRef.current?.scrollToOffset({ animated: false, offset: 0 })
      );
    } catch (error) {
      if (roomGenRef.current !== generation) {
        return;
      }
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn't load the latest messages"
      );
    }
  }, [options, roomId, slug]);

  const reactToMessage = useCallback(
    async (message: CommunityChatMessage, emoji: string) => {
      setActionMessage(null);
      try {
        const requestOptions = await options();
        await updateCommunityChatReaction(
          slug,
          roomId,
          {
            emoji,
            messageId: message.id,
            reacted: !message.reactions?.some(
              (reaction) => reaction.emoji === emoji && reaction.reacted
            ),
          },
          requestOptions
        );
        const result = await fetchCommunityChatMessage(
          slug,
          roomId,
          message.id,
          requestOptions
        );
        mergeMessages([result.message]);
      } catch (error) {
        setActionError(
          error instanceof Error
            ? error.message
            : "Couldn't update your reaction"
        );
      }
    },
    [mergeMessages, options, roomId, slug]
  );

  const createThread = useCallback(async () => {
    if (!threadSource || !threadName.trim() || creatingThread) {
      return;
    }
    threadRequestId.current ??= randomUUID();
    setCreatingThread(true);
    setActionError(null);
    try {
      const { thread } = await createCommunityChatPublicThread(
        slug,
        channelId,
        {
          clientId: threadRequestId.current,
          name: threadName.trim(),
          sourceMessageId: threadSource.id,
        },
        await options()
      );
      setThreadSource(null);
      router.push(threadUrl(slug, channelId, thread.id));
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Couldn't create this thread"
      );
    } finally {
      setCreatingThread(false);
    }
  }, [
    channelId,
    creatingThread,
    options,
    router,
    slug,
    threadName,
    threadSource,
  ]);

  async function applyMessageMutation() {
    if (!actionMessage || !messageActionMode || mutatingMessage) {
      return;
    }
    setMutatingMessage(true);
    setActionError(null);
    try {
      const result = await mutateCommunityChatMessage(
        slug,
        actionMessage.id,
        {
          content:
            messageActionMode === "EDIT" ? editContent.trim() : undefined,
          revision: actionMessage.revision,
        },
        messageActionMode,
        await options()
      );
      mergeMessages([result.message]);
      setActionMessage(null);
      setMessageActionMode(null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Couldn’t update this message."
      );
      if (error instanceof CommunityChatApiError && error.status === 409) {
        try {
          const latest = await fetchCommunityChatMessage(
            slug,
            roomId,
            actionMessage.id,
            await options()
          );
          mergeMessages([latest.message]);
          if (latest.message.deletedAt) {
            setActionMessage(null);
            setMessageActionMode(null);
          } else {
            setActionMessage(latest.message);
            setActionError(
              "This message changed. The preview above is current; review it before saving again."
            );
          }
        } catch {
          setActionError(
            "Couldn’t refresh this message. Close and reopen its actions to retry."
          );
        }
      }
    } finally {
      setMutatingMessage(false);
    }
  }

  async function toggleMessagePin() {
    if (!actionMessage || mutatingMessage) {
      return;
    }
    setMutatingMessage(true);
    setActionError(null);
    try {
      await updateCommunityChatPin(
        slug,
        roomId,
        { messageId: actionMessage.id, pinned: !actionMessage.pinned },
        await options()
      );
      const result = await fetchCommunityChatMessage(
        slug,
        roomId,
        actionMessage.id,
        await options()
      );
      mergeMessages([result.message]);
      setActionMessage(null);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Couldn’t update this pin."
      );
    } finally {
      setMutatingMessage(false);
    }
  }

  async function openPins() {
    if (loadingPins) {
      return;
    }
    setLoadingPins(true);
    setActionError(null);
    try {
      const result = await fetchCommunityChatPins(
        slug,
        roomId,
        await options()
      );
      setPins(result.messages);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Couldn’t load pinned messages."
      );
    } finally {
      setLoadingPins(false);
    }
  }

  const submit = useCallback(
    async (text: string, stickerId?: string, retry = false) => {
      const state = sendStateRef.current;
      if (state.kind === "sending" || (state.kind === "failed" && !retry)) {
        return;
      }
      const outgoing = retry
        ? pending
        : {
            clientId: randomUUID(),
            ...(stickerId ? { stickerId } : { content: text.trim() }),
            replyToId: replyTarget?.id,
          };
      if (
        !outgoing ||
        (!outgoing.content && !outgoing.stickerId) ||
        !permissions?.canSend
      ) {
        return;
      }
      const sending: CommunityChatSendState = {
        clientId: outgoing.clientId,
        kind: "sending",
      };
      sendStateRef.current = sending;
      setSendState(sending);
      setPending(outgoing);
      if (!retry) {
        if (outgoing.content) {
          useMessageTextDraft.getState().clear(draftKey);
        }
        setReplyTarget(null);
      }
      // A response from a previous room cannot change the current transcript.
      const generation = roomGenRef.current;
      const active = () => {
        const { current } = sendStateRef;
        return (
          roomGenRef.current === generation &&
          current.kind === "sending" &&
          current.clientId === outgoing.clientId
        );
      };
      try {
        const result = await sendCommunityChatMessage(
          slug,
          roomId,
          outgoing,
          await options()
        );
        if (!active()) {
          return;
        }
        if (atLatestRef.current) {
          mergeMessages([result.message]);
        } else {
          setNewActivity(true);
        }
        clearSubmission();
        if (atLatestRef.current) {
          requestAnimationFrame(() =>
            listRef.current?.scrollToOffset({ animated: false, offset: 0 })
          );
        }
      } catch (error) {
        if (!active()) {
          return;
        }
        setPending(outgoing);
        const failed: CommunityChatSendState = {
          clientId: outgoing.clientId,
          error: error instanceof Error ? error.message : "Message didn't send",
          kind: "failed",
        };
        sendStateRef.current = failed;
        setSendState(failed);
      }
    },
    [
      clearSubmission,
      draftKey,
      roomId,
      mergeMessages,
      options,
      pending,
      replyTarget,
      permissions?.canSend,
      slug,
    ]
  );

  // Memoized timeline list callbacks (audit P1-1, P1-2): the inline
  // renderItem, ListEmpty, ListFooter and onScroll used to be recreated every
  // render, defeating the memo on each row. Stable identities here mean a new
  // message only re-renders the rows it touches.
  const messageKeyExtractor = useCallback(
    (message: CommunityChatMessage) => message.id,
    []
  );
  const threadsBySource = useMemo(() => {
    const rooms = new Map<string, CommunityChatThreadSummary["room"]>();
    for (const thread of threads) {
      if (thread.sourceMessage) {
        rooms.set(thread.sourceMessage.id, thread.room);
      }
    }
    return rooms;
  }, [threads]);
  const openMessageActions = useCallback(
    (message: CommunityChatMessage) => setActionMessage(message),
    []
  );
  const openMessageThread = useCallback(
    (linkedRoomId: string) =>
      router.push(threadUrl(slug, channelId, linkedRoomId)),
    [channelId, router, slug]
  );
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(() => {
    if (!highlighted) {
      return;
    }
    const timer = setTimeout(() => setHighlighted(null), 1800);
    return () => clearTimeout(timer);
  }, [highlighted]);
  const jumpToMessage = useCallback(
    (id: string) => {
      const index = messages.findIndex((message) => message.id === id);
      if (index === -1) {
        if (threadId) {
          router.push({
            params: {
              "channel-id": channelId,
              message: id,
              slug,
              "thread-id": threadId,
            },
            pathname: "/a/[slug]/chat/[channel-id]/threads/[thread-id]",
          });
        } else {
          router.push({
            params: {
              "channel-id": channelId,
              message: id,
              slug,
            },
            pathname: "/a/[slug]/chat/[channel-id]",
          });
        }
        return;
      }
      listRef.current?.scrollToIndex({
        index,
        viewPosition: 0.5,
        animated: true,
      });
      setHighlighted(id);
    },
    [channelId, messages, router, slug, threadId]
  );
  const renderMessage = useCallback<
    NonNullable<FlatListProps<CommunityChatMessage>["renderItem"]>
  >(
    ({ index, item }) => {
      const previous = messages[index + 1];
      const { startsDay, grouped } = chatGroup(item, previous);
      return (
        <CommunityChatMessageRow
          accent={communityAccent}
          apiBase={apiBase}
          canReact={permissions?.canSend ?? false}
          active={
            actionMessage?.id === item.id ||
            (highlighted ?? anchorId) === item.id
          }
          community={detail?.community ?? null}
          wide={width >= 640}
          grouped={grouped}
          startsDay={startsDay}
          onJump={jumpToMessage}
          thread={threadId ? undefined : threadsBySource.get(item.id)}
          message={item}
          onOpenActions={openMessageActions}
          onOpenThread={openMessageThread}
          onReact={reactToMessage}
        />
      );
    },
    [
      apiBase,
      communityAccent,
      detail?.community,
      messages,
      openMessageActions,
      openMessageThread,
      permissions?.canSend,
      reactToMessage,
      anchorId,
      actionMessage?.id,
      width,
      threadId,
      threadsBySource,
      highlighted,
      jumpToMessage,
    ]
  );
  const channelName =
    room?.name ??
    channels.find((channel) => channel.id === channelId)?.name ??
    "Community chat";
  const listEmpty = useMemo(
    () => (
      <View style={styles.emptyMessages}>
        {detail ? (
          <CommunityAvatar community={detail.community} size={56} />
        ) : null}
        <Text style={[styles.stateTitle, { color: theme.inputText }]}>
          A fresh place to start
        </Text>
        <Text style={[styles.stateBody, { color: theme.dividerText }]}>
          {threadId ? "No replies yet." : `Welcome to ${channelName}.`}{" "}
          {permissions?.canSend
            ? threadId
              ? "Be the first to reply."
              : "Say hello to the community."
            : "Community conversations will appear here."}
        </Text>
      </View>
    ),
    [
      detail,
      permissions?.canSend,
      theme.dividerText,
      theme.inputText,
      threadId,
      channelName,
    ]
  );
  const listFooter = useMemo(() => <CommunityChatRowsSkeleton />, []);
  const discardFailedSend = useCallback(() => {
    if (sendStateRef.current.kind === "failed") {
      clearSubmission();
    }
  }, [clearSubmission]);
  const handleClearReply = useCallback(() => {
    setReplyTarget(null);
  }, []);
  // Pinned to the live tail only while the reader is actually there. An
  // unconditional snap fires on every mounting image as well, yanking a
  // reader who just scrolled up back to the bottom.
  const handleContentSizeChange = useCallback(() => {
    if (!atLatestRef.current) {
      return;
    }
    if (
      !shouldSnapTimelineToLatest({
        dragging: draggingRef.current,
        lastOffsetY: lastOffsetY.current,
        lastScrollAtMs: lastScrollAtMs.current,
        nowMs: Date.now(),
      })
    ) {
      return;
    }
    listRef.current?.scrollToOffset({ animated: false, offset: 0 });
  }, []);
  const handleTimelineScroll = useCallback<
    NonNullable<FlatListProps<CommunityChatMessage>["onScroll"]>
  >((event) => {
    lastOffsetY.current = event.nativeEvent.contentOffset.y;
    lastScrollAtMs.current = Date.now();
    const nearLatest =
      windowAtLiveTail.current && event.nativeEvent.contentOffset.y < 64;
    atLatestRef.current = nearLatest;
    setAtLatest(nearLatest);
    if (nearLatest) {
      setNewActivity(false);
    }
  }, []);
  const handleBeginDrag = useCallback(() => {
    draggingRef.current = true;
    lastScrollAtMs.current = Date.now();
  }, []);
  const handleEndDrag = useCallback(() => {
    draggingRef.current = false;
    lastScrollAtMs.current = Date.now();
  }, []);
  const handleScrollToIndexFailed = useCallback<
    NonNullable<FlatListProps<CommunityChatMessage>["onScrollToIndexFailed"]>
  >(
    (info) =>
      listRef.current?.scrollToOffset({
        animated: false,
        offset: Math.max(0, info.averageItemLength * info.index),
      }),
    []
  );
  const handleEndReached = useCallback(() => {
    void loadOlder();
  }, [loadOlder]);

  if (accessRevoked) {
    return (
      <View style={[styles.state, { backgroundColor: theme.containerBg }]}>
        <Text
          accessibilityRole="alert"
          style={[styles.stateBody, { color: theme.inputText }]}
        >
          Your access to this conversation changed.
        </Text>
        <StatusActionButton
          label="Back to community"
          onPress={() => switchSection()}
        />
      </View>
    );
  }

  const sending = sendState.kind === "sending";
  const sendError = sendState.kind === "failed" ? sendState.error : null;
  const parentChannelName =
    channels.find((channel) => channel.id === channelId)?.name ?? "channel";
  const threadRoot = threadId
    ? threads.find((thread) => thread.room.id === threadId)?.sourceMessage
    : null;
  const inputStyle = premiumInput(isDark, false);

  const page = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={0}
      style={[
        styles.root,
        { backgroundColor: theme.containerBg, paddingTop: insets.top },
      ]}
    >
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View
          style={{
            flex: 1,
            display: showDetails && width < 1280 ? "none" : "flex",
          }}
        >
          <View
            className="min-h-16 flex-row items-center gap-2 border-b px-3 py-2"
            style={{
              borderBottomColor: theme.cardBorder,
              backgroundColor: theme.backgroundAlt,
            }}
          >
            {threadId ? (
              <IconButton3D
                icon={ArrowLeft}
                size={36}
                iconSize={18}
                accessibilityLabel="Back to channel"
                onPress={() => switchSection(`/a/${slug}/chat/${channelId}`)}
              />
            ) : null}
            <IconButton3D
              icon={PanelLeft}
              inset
              size={36}
              iconSize={16}
              accessibilityLabel="Toggle community sidebar"
              expanded={channelsOpen}
              onPress={() => setChannelsOpen(true)}
            />
            <View className="min-w-0 flex-1 flex-row items-center gap-2.5 px-1">
              {!threadId || width >= 360 ? (
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 10,
                    backgroundColor: theme.cardBg,
                  }}
                >
                  {detail ? (
                    <CommunityAvatar community={detail.community} size={32} />
                  ) : null}
                </View>
              ) : null}
              <View className="min-w-0 flex-1 gap-0.5">
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  className="font-sofiaProSoftBold text-[15px] leading-5"
                  style={{ color: theme.inputText }}
                >
                  {detail?.community.name ?? slug}
                </Text>
                <Text
                  numberOfLines={threadId ? 2 : 1}
                  className="font-sofiaProSoft text-xs leading-4"
                  style={{ color: theme.dividerText }}
                >
                  {reconnecting ? "Reconnecting…" : channelName}
                </Text>
              </View>
            </View>
            <IconButton3D
              accessibilityLabel="Conversation details and tools"
              icon={MoreHorizontal}
              inset
              size={36}
              iconSize={20}
              expanded={showDetails}
              disabled={!detail || !room || Boolean(loadError)}
              onPress={() => setDetailsOpen((current) => !current)}
            />
          </View>
          {actionError ? (
            <View
              style={[
                styles.retryRow,
                { paddingHorizontal: 16, paddingVertical: 8 },
              ]}
              accessibilityLiveRegion="polite"
            >
              <Text
                style={[styles.retryText, { color: theme.errorBannerText }]}
              >
                {actionError}
              </Text>
              <Pressable
                accessibilityLabel="Dismiss error"
                onPress={() => setActionError(null)}
              >
                <X color={theme.dividerText} size={18} />
              </Pressable>
            </View>
          ) : null}
          {threadRoot && !loading && !loadError ? (
            <ThreadOrigin key={threadRoot.id} message={threadRoot} />
          ) : null}
          {loading ? (
            <CommunityChatLoading embedded />
          ) : loadError ? (
            <View style={styles.state}>
              <Text style={[styles.stateTitle, { color: theme.inputText }]}>
                {loadError}
              </Text>
              <StatusActionButton
                label="Try again"
                onPress={() => void loadPage()}
              />
            </View>
          ) : (
            <>
              <FlatList
                showsHorizontalScrollIndicator={false}
                {...LIST_VIRTUALIZATION_PROPS}
                inverted={messages.length > 0}
                contentContainerStyle={[
                  styles.messageList,
                  width >= 640 && { paddingHorizontal: 20 },
                ]}
                data={messages}
                keyExtractor={messageKeyExtractor}
                ListEmptyComponent={listEmpty}
                ListFooterComponent={loadingOlder ? listFooter : undefined}
                onViewableItemsChanged={onViewableMessagesChanged}
                viewabilityConfig={CHAT_VIEWABILITY_CONFIG}
                onContentSizeChange={handleContentSizeChange}
                onScroll={handleTimelineScroll}
                onScrollBeginDrag={handleBeginDrag}
                onScrollEndDrag={handleEndDrag}
                scrollEventThrottle={100}
                onScrollToIndexFailed={handleScrollToIndexFailed}
                onEndReached={handleEndReached}
                onEndReachedThreshold={0.3}
                ref={listRef}
                renderItem={renderMessage}
                showsVerticalScrollIndicator={false}
              />
              {!atLatest ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void jumpToLatest()}
                  style={{
                    alignItems: "center",
                    alignSelf: "center",
                    backgroundColor: theme.cardBg,
                    borderColor: theme.cardBorder,
                    borderRadius: 22,
                    borderWidth: StyleSheet.hairlineWidth,
                    flexDirection: "row",
                    gap: 6,
                    marginVertical: 6,
                    minHeight: 40,
                    paddingHorizontal: 16,
                  }}
                >
                  <ArrowDown color={communityAccent} size={15} />
                  <Text
                    style={[styles.retryAction, { color: communityAccent }]}
                  >
                    {newActivity
                      ? "New messages · Jump to latest"
                      : "Jump to latest"}
                  </Text>
                </Pressable>
              ) : null}
              {pending &&
              sendState.kind !== "idle" &&
              !messages.some(
                (message) =>
                  message.senderId === user?.id &&
                  message.clientId === pending.clientId
              ) ? (
                <View
                  style={{
                    alignSelf: "flex-end",
                    marginHorizontal: 16,
                    marginBottom: 8,
                    maxWidth: "78%",
                    backgroundColor: theme.cardBg,
                    borderRadius: 14,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                  }}
                >
                  <Text style={{ color: theme.inputText }} numberOfLines={4}>
                    {pending.content ?? "Sticker"}
                  </Text>
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.dividerText, fontSize: 12 }}
                  >
                    {sendState.kind === "failed"
                      ? "Failed to send"
                      : "Sending…"}
                  </Text>
                </View>
              ) : null}
              {user &&
              !detail?.membership &&
              !permissions?.isMember &&
              permissions?.writeRestriction === "JOIN" ? (
                <View
                  style={[
                    styles.readOnly,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.cardBorder,
                      marginBottom: Math.max(insets.bottom, 8),
                    },
                  ]}
                >
                  <ChatJoinPrompt slug={slug} onJoined={loadPage} />
                </View>
              ) : !permissions?.canSend ? (
                <View
                  style={[
                    styles.readOnly,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.cardBorder,
                      marginBottom: Math.max(insets.bottom, 8),
                    },
                  ]}
                >
                  {replyTarget ? (
                    <View style={[styles.retryRow, { width: "100%" }]}>
                      <Reply color={communityAccent} size={14} />
                      <Text
                        numberOfLines={1}
                        style={[styles.retryText, { color: theme.dividerText }]}
                      >
                        Replying to {userLabel(replyTarget)}
                      </Text>
                      <Pressable
                        accessibilityLabel="Cancel reply"
                        onPress={handleClearReply}
                      >
                        <X color={theme.dividerText} size={18} />
                      </Pressable>
                    </View>
                  ) : null}
                  <Text
                    style={[styles.readOnlyText, { color: theme.dividerText }]}
                  >
                    {permissions?.writeRestriction === "TIMEOUT"
                      ? "You’re timed out. You can read along until your timeout ends."
                      : permissions?.writeRestriction === "BANNED"
                        ? "You can read public conversations, but can’t contribute to this community."
                        : permissions?.writeRestriction === "PENDING"
                          ? "Your membership is pending approval. You can read along for now."
                          : permissions?.writeRestriction === "ARCHIVED"
                            ? "This conversation is archived. Its history is still available."
                            : permissions?.writeRestriction === "LOCKED"
                              ? "This conversation is locked. New messages are paused."
                              : !permissions?.isMember
                                ? "Join this community to add to the conversation."
                                : room?.channelType === "ANNOUNCEMENT"
                                  ? "Only community staff can post updates here."
                                  : "You can read this conversation, but can’t send messages right now."}
                  </Text>
                </View>
              ) : (
                <CommunityChatComposer
                  wide={width >= 640}
                  accent={communityAccent}
                  channelName={channelName}
                  draftKey={draftKey}
                  thread={Boolean(threadId)}
                  inputRef={composerRef}
                  onClearReply={handleClearReply}
                  onDiscardFailedSend={discardFailedSend}
                  key={roomId}
                  onSticker={(id) => submit("", id)}
                  onRetry={() => void submit("", undefined, true)}
                  onSubmit={(text) => void submit(text)}
                  replyingToName={replyTarget ? userLabel(replyTarget) : null}
                  replyText={
                    replyTarget?.payload?.type === "text"
                      ? replyTarget.payload.content
                      : undefined
                  }
                  sendError={sendError}
                  sending={sending}
                />
              )}
            </>
          )}
        </View>
        {showDetails && detail && room ? (
          <View
            style={{
              width: width < 1280 ? "100%" : 336,
              borderLeftColor: theme.cardBorder,
              borderLeftWidth: StyleSheet.hairlineWidth,
            }}
          >
            <CommunityChatDetails
              key={room.id}
              community={detail.community}
              channelName={channelName}
              thread={Boolean(threadId)}
              topic={room.topic}
              announcement={room.channelType === "ANNOUNCEMENT"}
              canReviewRequests={Boolean(
                permissions?.canManage &&
                canReviewCommunityRequests(
                  detail.community.type,
                  detail.membership
                )
              )}
              onClose={() => setDetailsOpen(false)}
              onCommunity={() => {
                setDetailsOpen(false);
                switchSection();
              }}
              loadingPins={loadingPins}
              onPins={() => {
                setDetailsOpen(false);
                void openPins();
              }}
              onPrivateThread={
                !threadId && permissions?.canSend
                  ? () => {
                      setActionError(null);
                      setDetailsOpen(false);
                      setPrivateThreadOpen(true);
                    }
                  : undefined
              }
              management={
                permissions?.canManage && room.kind === "CHANNEL" ? (
                  <CommunityChannelSettings
                    canArchive={channels.length > 1}
                    onUpdated={(updated) => {
                      setChannels((current) =>
                        current
                          .map((channel) =>
                            channel.id === updated.id ? updated : channel
                          )
                          .filter((channel) => !channel.archived)
                          .slice()
                          .sort(
                            (left, right) => left.sortOrder - right.sortOrder
                          )
                      );
                      setRoom(updated);
                      setDetailsOpen(false);
                      if (updated.archived) {
                        router.replace({
                          params: { slug },
                          pathname: "/a/[slug]/chat",
                        });
                      }
                    }}
                    options={options}
                    room={room}
                    slug={slug}
                  />
                ) : null
              }
            >
              {user &&
              threadId === room.id &&
              room.kind === "THREAD" &&
              room.visibility === "PRIVATE" &&
              permissions?.isMember ? (
                <PrivateThreadDevices room={room.id} actor={user.id} />
              ) : null}
              {threadId && permissions?.isMember ? (
                <CommunityThreadFollowButton
                  key={
                    messages.find((message) => message.senderId === user?.id)
                      ?.id ?? "new"
                  }
                  options={options}
                  slug={slug}
                  threadId={threadId}
                />
              ) : null}
            </CommunityChatDetails>
          </View>
        ) : null}
      </View>
      {!loadError && pins ? (
        <DialogPanel
          description="Messages community staff saved in this conversation."
          onClose={() => setPins(null)}
          title="Pinned messages"
        >
          {pins.length ? (
            <View>
              {pins.map((message) => (
                <Pressable
                  accessibilityRole="button"
                  key={message.id}
                  onPress={() => {
                    setPins(null);
                    jumpToMessage(message.id);
                  }}
                  style={styles.actionRow}
                >
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text
                      style={[styles.channelName, { color: theme.inputText }]}
                    >
                      {userLabel(message)}
                    </Text>
                    <Text
                      numberOfLines={4}
                      style={[styles.messageText, { color: theme.dividerText }]}
                    >
                      {message.payload?.type === "text"
                        ? message.payload.content
                        : "Message"}
                    </Text>
                    <Text
                      style={[styles.channelTopic, { color: communityAccent }]}
                    >
                      Jump to message →
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text style={[styles.messageText, { color: theme.dividerText }]}>
              No pinned messages yet.
            </Text>
          )}
        </DialogPanel>
      ) : null}
      {!loadError && actionMessage ? (
        <DialogPanel
          leading={
            <UserAvatar
              url={actionMessage.sender.avatarUrl}
              username={actionMessage.sender.username}
              size={40}
            />
          }
          description={userLabel(actionMessage)}
          busy={mutatingMessage}
          onClose={() => {
            setActionMessage(null);
            setMessageActionMode(null);
            setActionError(null);
          }}
          title={
            messageActionMode === "EDIT"
              ? "Edit message"
              : messageActionMode === "DELETE"
                ? "Delete message?"
                : "Message actions"
          }
        >
          <View
            style={{
              backgroundColor: inputStyle.background,
              boxShadow: inputStyle.shadows,
              borderRadius: 12,
              padding: 12,
              marginBottom: 16,
            }}
          >
            <Text
              numberOfLines={3}
              style={[styles.messageText, { color: theme.inputText }]}
            >
              {actionMessage.payload?.type === "text"
                ? actionMessage.payload.content
                : "Message"}
            </Text>
          </View>
          {messageActionMode ? (
            <View style={{ gap: 12 }}>
              {messageActionMode === "EDIT" ? (
                <TextInput
                  accessibilityLabel="Edit message"
                  autoFocus
                  editable={!mutatingMessage}
                  maxLength={4000}
                  multiline
                  onChangeText={setEditContent}
                  placeholderTextColor={inputStyle.placeholder}
                  style={{
                    backgroundColor: inputStyle.background,
                    borderRadius: 14,
                    boxShadow: inputStyle.shadows,
                    color: inputStyle.text,
                    fontFamily: "SofiaProReg",
                    minHeight: 100,
                    padding: 12,
                    textAlignVertical: "top",
                  }}
                  value={editContent}
                />
              ) : (
                <Text
                  style={[styles.messageText, { color: theme.dividerText }]}
                >
                  The message becomes a deleted-message marker. Existing thread
                  replies remain available.
                </Text>
              )}
              <StatusActionButton
                disabled={
                  mutatingMessage ||
                  (messageActionMode === "EDIT" && !editContent.trim())
                }
                label={
                  mutatingMessage
                    ? "Saving…"
                    : messageActionMode === "EDIT"
                      ? "Save changes"
                      : "Delete message"
                }
                onPress={() => void applyMessageMutation()}
              />
              <Pressable
                accessibilityRole="button"
                disabled={mutatingMessage}
                onPress={() => {
                  setMessageActionMode(null);
                  setActionError(null);
                }}
                style={styles.actionRow}
              >
                <Text style={[styles.channelName, { color: theme.inputText }]}>
                  Cancel
                </Text>
              </Pressable>
            </View>
          ) : (
            <CommunityChatMessageActions
              onBlocked={() => {
                setActionMessage(null);
                setPins(null);
                setThreads([]);
                setThreadSource(null);
                void loadPage();
              }}
              accent={communityAccent}
              gating={{
                canManage: permissions?.canManage ?? false,
                canSend: permissions?.canSend ?? false,
                hasThread: threadsBySource.has(actionMessage.id),
                isOwn: actionMessage.senderId === user?.id,
                pinned: actionMessage.pinned ?? false,
                threadId,
              }}
              message={actionMessage}
              onCopyLink={() => {
                const link = `asocialmedia://a/${slug}/chat/${channelId}?message=${actionMessage.id}`;
                const copy = async () => {
                  try {
                    await Clipboard.setStringAsync(link);
                    setActionMessage(null);
                    toast({ title: "Message link copied" });
                  } catch {
                    setActionError(
                      "Couldn't copy the message link. Please try again."
                    );
                  }
                };
                void copy();
              }}
              onDelete={() => {
                setMessageActionMode("DELETE");
                setActionError(null);
              }}
              onEdit={() => {
                setEditContent(
                  actionMessage.payload?.type === "text"
                    ? actionMessage.payload.content
                    : ""
                );
                setMessageActionMode("EDIT");
                setActionError(null);
              }}
              onPin={() => void toggleMessagePin()}
              onReact={(emoji) => void reactToMessage(actionMessage, emoji)}
              onReply={() => {
                setReplyTarget(actionMessage);
                setActionMessage(null);
                requestAnimationFrame(() => composerRef.current?.focus());
              }}
              onStartThread={() => {
                setThreadSource(actionMessage);
                setThreadName(
                  actionMessage.payload?.type === "text"
                    ? (actionMessage.payload.content
                        .split("\n")[0]
                        ?.slice(0, 64) ?? "")
                    : ""
                );
                threadRequestId.current = randomUUID();
                setActionMessage(null);
                setActionError(null);
              }}
            />
          )}
          {actionError ? (
            <Text
              accessibilityRole="alert"
              style={[styles.retryText, { color: theme.errorBannerText }]}
            >
              {actionError}
            </Text>
          ) : null}
        </DialogPanel>
      ) : null}
      {!loadError && threadSource ? (
        <DialogPanel
          busy={creatingThread}
          description={`Everyone with access to ${parentChannelName} can read and join this thread.`}
          onClose={() => setThreadSource(null)}
          title="Start a thread"
        >
          <Text
            numberOfLines={3}
            style={[
              styles.messageText,
              { color: theme.dividerText, marginBottom: 16 },
            ]}
          >
            {threadSource.payload?.type === "text"
              ? threadSource.payload.content
              : "Message"}
          </Text>
          <Text
            style={[
              styles.channelName,
              { color: theme.inputText, marginBottom: 8 },
            ]}
          >
            Thread name
          </Text>
          <TextInput
            accessibilityLabel="Thread name"
            autoFocus
            editable={!creatingThread}
            maxLength={64}
            onChangeText={setThreadName}
            placeholder="Give this conversation a name"
            placeholderTextColor={inputStyle.placeholder}
            style={{
              backgroundColor: inputStyle.background,
              borderRadius: 12,
              boxShadow: inputStyle.shadows,
              color: inputStyle.text,
              fontFamily: "SofiaProReg",
              marginBottom: 16,
              minHeight: 48,
              paddingHorizontal: 12,
            }}
            value={threadName}
          />
          {actionError ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[
                styles.retryText,
                { color: theme.errorBannerText, marginBottom: 12 },
              ]}
            >
              {actionError}
            </Text>
          ) : null}
          <StatusActionButton
            disabled={creatingThread || !threadName.trim()}
            label={creatingThread ? "Starting…" : "Start thread"}
            onPress={() => void createThread()}
          />
        </DialogPanel>
      ) : null}
      {privateThreadOpen && !loadError && !accessRevoked && user ? (
        <CommunityPrivateThreadDialog
          slug={slug}
          channelId={channelId}
          userId={user.id}
          options={options}
          onClose={() => setPrivateThreadOpen(false)}
          onCreated={(id) => {
            setPrivateThreadOpen(false);
            router.push(threadUrl(slug, channelId, id));
          }}
        />
      ) : null}
    </KeyboardAvoidingView>
  );
  const sidebar = (
    <CommunityNavigationDrawer
      about={
        detail && rosterAccess?.visible ? (
          <CommunityAboutCard detail={detail} />
        ) : undefined
      }
      rules={
        detail && rosterAccess?.visible ? (
          <CommunityRules rules={detail.community.rules} />
        ) : null
      }
      people={
        rosterAccess?.visible ? (
          <CommunityRosterCard
            key={JSON.stringify([slug, user?.id, rosterAccess.canModerate])}
            canModerate={rosterAccess.canModerate}
            slug={slug}
            viewerId={user?.id}
            onProfile={(username) => {
              setChannelsOpen(false);
              router.push({
                pathname: "/users/[username]",
                params: { username },
              });
            }}
          />
        ) : undefined
      }
      avatarUrl={detail?.community.avatarUrl ?? null}
      active="chat"
      accentColor={detail?.community.accentColor ?? null}
      channelId={channelId}
      channels={channels}
      canManageChannels={permissions?.canManage}
      communityName={detail?.community.name ?? slug}
      onClose={() => setChannelsOpen(false)}
      slug={slug}
      threadId={threadId}
      threads={threads}
      viewerId={user?.id}
    />
  );
  return (
    <SidebarReveal
      placeholder={
        <CommunitySidebarPlaceholder
          side="left"
          onClose={() => setChannelsOpen(false)}
        />
      }
      side="left"
      open={channelsOpen}
      onOpenChange={setChannelsOpen}
      sidebar={sidebar}
    >
      {page}
    </SidebarReveal>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingVertical: 10,
  },
  channelName: { fontFamily: "SofiaProBold", fontSize: 15 },
  channelTopic: { fontFamily: "SofiaProReg", fontSize: 12, marginTop: 3 },
  emptyMessages: {
    alignItems: "center",
    gap: 8,
    justifyContent: "center",
    paddingVertical: 30,
    flexGrow: 1,
    paddingHorizontal: 24,
  },
  // The inverted list puts its bottom padding above the oldest message.
  messageList: {
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 24,
  },
  messageText: { fontFamily: "SofiaProReg", fontSize: 15, lineHeight: 22 },
  readOnly: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  readOnlyText: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    textAlign: "center",
  },
  retryAction: { fontFamily: "SofiaProBold", fontSize: 12 },
  retryRow: {
    alignItems: "center",
    flexBasis: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  retryText: { flex: 1, fontFamily: "SofiaProReg", fontSize: 11 },
  root: { flex: 1 },
  state: {
    alignItems: "center",
    flex: 1,
    gap: 12,
    justifyContent: "center",
    padding: 28,
  },
  stateBody: { fontFamily: "SofiaProReg", fontSize: 13, textAlign: "center" },
  stateTitle: { fontFamily: "SofiaProBold", fontSize: 17, textAlign: "center" },
});
