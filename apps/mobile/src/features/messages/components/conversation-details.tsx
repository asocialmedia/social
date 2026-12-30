import { blockPresentation } from "@asm/messages";
import { Host, Slider } from "@expo/ui";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  BellOff,
  Ban,
  Flag,
  UserRound,
  Volume2,
  Check,
  Palette,
  Wallpaper,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, Text, View } from "react-native";

import chatDoodle from "@/assets/images/chat-doodle.webp";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { showDialog } from "@/components/feedback/dialog-queue";
import { StatusActionButton } from "@/components/feedback/status-action-button";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { themeText } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useInstall } from "@/features/auth/state/install";
import { UserBadge } from "@/features/home/components/user-badge";
import { uploadMedia } from "@/features/media-upload/lib/upload-client";
import {
  fetchDenInformation,
  fetchSharedConversationItems,
  hydrateSearchHits,
  leaveDen,
  setConversationWallpaperUpload,
  updateConversationPrefs,
} from "@/features/messages/lib/client";
import type {
  ConversationPrefs,
  DenInformation,
  SharedConversationPage,
} from "@/features/messages/lib/client";
import {
  conversationKind,
  conversationLeft,
  conversationName,
} from "@/features/messages/lib/conversation-presentation";
import {
  CONVERSATION_THEMES,
  resolveConversationTheme,
  sentBubbleShadows,
} from "@/features/messages/lib/conversation-theme";
import {
  decryptMessageWithBaseKey,
  getMediaAttachments,
} from "@/features/messages/lib/crypto";
import { surface3d } from "@/features/messages/lib/message-recipes";
import type { MessageConversationData } from "@/features/messages/lib/types";
import {
  pickProfileImage,
  stabilizePickedImage,
} from "@/features/profile/lib/profile-media";
import { BlockDialog } from "@/features/settings/components/block-dialog";
// oxlint-disable eslint/no-await-in-loop -- Reconciliation follows opaque cursors sequentially and decrypts one bounded page at a time.
import { SafetyDialog } from "@/features/settings/components/safety-dialog";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { secureMessaging } from "../../../../modules/secure-messaging/src";
import { blockMessageUser } from "../lib/client";
import { mergeSharedReferencePages } from "../lib/shared-reference-pages";
import { conversationListStore } from "../state/conversation-list-store";
import { purgeCachedConversation } from "../state/message-cache";
import { ChatDetailsDrawer, DetailsBanner } from "./chat-details-drawer";
import { NativeChatLifecycleTools } from "./chat-lifecycle-tools";
import { ChatTabs, ChatSettingsGroup, ChatSetting } from "./chat-settings";
import { DenAvatar } from "./den-avatar";
import { DenRoster } from "./den-roster";
import { DenSettings } from "./den-settings";
import { MessageMediaViewer } from "./message-media-viewer";
import { MessagePostPreview } from "./message-post-preview";
import { MessageImage } from "./messages-primitives";
import { ConversationListSkeleton } from "./messages-skeleton";
import { PrivateDevices } from "./private-devices";
import { SavedDenHistory } from "./saved-den-history";

export function ConversationDetails({
  conversation,
  presence,
  contentRevision,
  userId,
  prefs,
  getBaseKeys,
  onPrefs,
  onClose,
  onJump,
  onRefresh,
}: {
  conversation: MessageConversationData;
  presence?: "online" | "idle";
  contentRevision: string;
  userId: string;
  prefs: ConversationPrefs;
  getBaseKeys: (id: string) => Promise<Uint8Array[]>;
  onPrefs: (prefs: ConversationPrefs) => void;
  onClose: () => void;
  onJump: (id: string) => void;
  onRefresh: () => void;
}) {
  const { theme, isDark } = useAppTheme();
  const colors = themeText(isDark);
  const router = useRouter();
  const [blocking, setBlocking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [tab, setTab] = useState(
    conversationKind(conversation) === "DEN" ? "members" : "details"
  );
  const [themeOpen, setThemeOpen] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [kind, setKind] = useState<"media" | "post" | "link">("media");
  const [den, setDen] = useState<DenInformation | null>(null);
  const [denError, setDenError] = useState<string | null>(null);
  const [denRevision, setDenRevision] = useState(0);
  const [shared, setShared] = useState<SharedConversationPage | null>(null);
  // The web media tab badges GIF tiles; the kind rides the row so the tile can
  // draw it without re-reading the payload.
  const [references, setReferences] = useState<
    {
      gif: boolean;
      key: string;
      messageId: string;
      url: string | null;
      label: string;
      postId: string | null;
    }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dim, setDim] = useState(prefs.wallpaperDim ?? 40);
  const dimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [sharedRevision, setSharedRevision] = useState(0);
  const [cursor, setCursor] = useState<string | undefined>();
  const pending = useRef(false);
  const sharedScope = `${userId}:${conversation.id}:${kind}`;
  const pageCache = useRef(
    new Map<
      string,
      {
        pages: Map<
          string,
          { rows: typeof references; page: SharedConversationPage }
        >;
        token: string;
      }
    >()
  );
  const sharedToken = `${conversation.updatedAt}:${contentRevision}:${sharedRevision}`;
  const [renderedScope, setRenderedScope] = useState(sharedScope);
  if (renderedScope !== sharedScope) {
    setRenderedScope(sharedScope);
    setReferences([]);
    setShared(null);
    setCursor(undefined);
    setViewerIndex(null);
  }
  const isDen = conversationKind(conversation) === "DEN";
  const peer = conversation.members.find(
    (member) => member.userId !== userId
  )?.user;
  const activeMembers = conversation.members.filter((member) => !member.leftAt);
  const title = conversationName(conversation, userId);
  const panel = surface3d(isDark);
  const chatTheme = resolveConversationTheme(prefs.themeKey);
  const wallpaperName = prefs.wallpaperKey === "doodle" ? "Doodle" : "None";

  // oxlint-disable react/exhaustive-effect-dependencies -- membership and metadata changes refresh manager permissions and invite values
  useEffect(() => {
    if (!isDen || denRevision < 0) {
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const result = await fetchDenInformation(conversation.id, {
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (active) {
          setDen(result);
          setDenError(null);
        }
      } catch {
        if (active) {
          setDenError("Couldn't load den details. Try again.");
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [
    conversation.id,
    conversation.updatedAt,
    conversation.membershipSeq,
    isDen,
    denRevision,
  ]);
  // oxlint-enable react/exhaustive-effect-dependencies
  useEffect(() => {
    if (sharedRevision < 0 || tab !== "shared") {
      return;
    }
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const options = {
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        };
        const held = pageCache.current.get(sharedScope);
        const refresh = held && held.token !== sharedToken;
        const cursors: (string | undefined)[] = refresh
          ? [undefined]
          : [cursor];
        const loaded = refresh
          ? new Map<
              string,
              { rows: typeof references; page: SharedConversationPage }
            >()
          : new Map(held?.pages);
        for (let pageIndex = 0; pageIndex < cursors.length; pageIndex += 1) {
          const pageCursor = cursors[pageIndex];
          const page = await fetchSharedConversationItems(
            conversation.id,
            kind,
            options,
            pageCursor,
            controller.signal
          );
          const ids = new Map(
            page.items.map((item) => [
              item.messageId,
              { id: item.messageId, revision: item.revision },
            ])
          );
          const hydrated = await hydrateSearchHits(
            conversation.id,
            [...ids.values()],
            options,
            controller.signal
          );
          const keys = await getBaseKeys(conversation.id);
          const rows: typeof references = [];
          for (const item of page.items) {
            const message = hydrated.messages.find(
              (row) => row.id === item.messageId
            );
            if (!message || message.deletedAt) {
              continue;
            }
            for (const key of keys) {
              try {
                const payload = decryptMessageWithBaseKey(
                  key,
                  message.senderId,
                  conversation.id,
                  message
                );
                let url: string | null = null;
                let postId: string | null = null;
                let label = payload.content ?? "Shared item";
                let gif = false;
                if (kind === "media" && payload.type === "media") {
                  // Keep server ordinals aligned with the normalized mixed attachment list.
                  const attachment = getMediaAttachments(payload)[item.ordinal];
                  url =
                    attachment &&
                    (attachment.kind === "gif" || attachment.kind === "image")
                      ? attachment.url
                      : null;
                  gif = attachment?.kind === "gif";
                  label = payload.content || "Shared image";
                }
                if (kind === "post") {
                  postId =
                    payload.type === "post" ? payload.postId : item.requiredId;
                  label = payload.content || "Shared post";
                }
                if (kind === "link") {
                  const links =
                    payload.content?.match(/https?:\/\/[^\s<>]+/g) ?? [];
                  url = links[item.ordinal] ?? null;
                  label = url ?? "Shared link";
                }
                rows.push({
                  gif,
                  key: `${item.messageId}:${item.ordinal}`,
                  label,
                  messageId: item.messageId,
                  postId,
                  url,
                });
                break;
              } catch {
                // A different readable epoch may own this reference.
              }
            }
          }
          if (!controller.signal.aborted) {
            loaded.set(pageCursor ?? "head", { page, rows });
            if (refresh && page.nextCursor && pageIndex + 1 < held.pages.size) {
              cursors.push(page.nextCursor);
            }
            if (pageIndex + 1 === cursors.length) {
              pageCache.current.set(sharedScope, {
                pages: loaded,
                token: sharedToken,
              });
              setShared([...loaded.values()].at(-1)?.page ?? page);
              setReferences(mergeSharedReferencePages(loaded.values()));
            }
            if (
              hydrated.deferredIds.length ||
              hydrated.unavailableIds.length ||
              rows.length < page.items.length
            ) {
              setError("Some shared items could not be read. Try again.");
            }
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setError("Couldn't load shared items. Please try again.");
        }
      }
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [
    sharedScope,
    sharedToken,
    conversation.id,
    cursor,
    getBaseKeys,
    kind,
    tab,
    sharedRevision,
  ]);
  const handleWritePrefs = async (
    patch: Parameters<typeof updateConversationPrefs>[1]
  ) => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await updateConversationPrefs(conversation.id, patch, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
      onPrefs(next);
    } catch {
      setError("Couldn't save this change. Your previous setting is kept.");
    }
    pending.current = false;
    setBusy(false);
  };
  const handleDim = (value: number) => {
    setDim(value);
    if (dimTimer.current) {
      clearTimeout(dimTimer.current);
    }
    dimTimer.current = setTimeout(() => {
      void handleWritePrefs({ wallpaperDim: value });
    }, 350);
  };
  const handleUploadWallpaper = async () => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const picked = await pickProfileImage("banner");
      if (picked) {
        const uploaded = await uploadMedia(
          stabilizePickedImage(picked).source,
          {
            conversationId: conversation.id,
            purpose: "wallpaper",
            waitForProcessing: true,
          }
        );
        const next = await setConversationWallpaperUpload(
          conversation.id,
          uploaded.mediaId,
          { apiBase: getApiBaseUrl(), cookie: await authClient.getCookie() }
        );
        onPrefs(next.prefs);
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "Couldn't upload this wallpaper. Try again."
      );
    }
    pending.current = false;
    setBusy(false);
  };
  const handleRemoveWallpaper = async () => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const next = await setConversationWallpaperUpload(conversation.id, null, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
      onPrefs(next.prefs);
    } catch {
      setError("Couldn't remove your wallpaper. Try again.");
    }
    pending.current = false;
    setBusy(false);
  };
  const leave = async () => {
    try {
      await leaveDen(conversation.id, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
      onClose();
      onRefresh();
    } catch {
      setError("Couldn't leave this den. Try again.");
    }
  };
  const { runWithInstallToken } = useInstall();
  const blockPeer = async () => {
    if (!peer || busy || isDen) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const confirmed = await runWithInstallToken(
        async () => {
          await blockMessageUser(peer.id, {
            apiBase: getApiBaseUrl(),
            cookie: await authClient.getCookie(),
          });
          return true;
        },
        () => false
      );
      if (!confirmed) {
        setBusy(false);
        return;
      }
    } catch {
      setBusy(false);
      setError(
        "Couldn't confirm the block. Check your connection and try again."
      );
      return;
    }
    conversationListStore.setSnapshot({
      rows: conversationListStore
        .getSnapshot()
        .rows.filter((row) => row.conversation.id !== conversation.id),
    });
    await purgeCachedConversation(conversation.id).catch(() => {
      logWarn("messages.block_cache_purge_failed");
    });
    onClose();
    router.replace("/messages");
    onRefresh();
  };
  const handleSafetyAction = (label: string) => {
    if (!peer || busy || isDen) {
      return;
    }
    if (label === "Block") {
      setError(null);
      setBlocking(true);
      return;
    }
    setReporting(true);
  };
  const handleLeave = () =>
    showDialog(
      "Leave den?",
      "Your history stays readable, but you won't receive new messages.",
      [
        { style: "cancel", text: "Cancel" },
        {
          onPress: () => {
            void leave();
          },
          style: "destructive",
          text: "Leave",
        },
      ]
    );
  const handleOpenReference = (reference: (typeof references)[number]) => {
    if (kind === "media" && reference.url) {
      setViewerIndex(
        references
          .filter((row) => row.url)
          .findIndex((row) => row.key === reference.key)
      );
      return;
    }
    if (reference.postId) {
      onClose();
      router.push({
        params: { postId: reference.postId },
        pathname: "/posts/[postId]",
      });
      return;
    }
    if (kind === "link" && reference.url) {
      const open = async () => {
        try {
          await Linking.openURL(reference.url ?? "");
        } catch {
          setError("Couldn't open this link.");
        }
      };
      void open();
      return;
    }
    onClose();
    onJump(reference.messageId);
  };
  // Web's per-kind empty copy for the shared tabs: a title plus the footnote
  // that says where items collect, so an empty tab reads as a state rather
  // than a gap.
  const SHARED_EMPTY_COPY = {
    link: {
      footnote: "Links sent in this chat collect here.",
      title: "No links yet",
    },
    media: {
      footnote: "Images and GIFs sent in this chat collect here.",
      title: "No media yet",
    },
    post: {
      footnote: "Posts shared in this chat collect here.",
      title: "No posts yet",
    },
  } as const;
  const SHARED_FOOTER_NOUN = {
    link: "links",
    media: "media",
    post: "posts",
  } as const;
  let sharedHint: string | null = null;
  let sharedFootnote: string | null = null;
  let sharedLoadingMore = false;
  if (loading && references.length === 0) {
    // The skeleton slot: web draws its 3D ring spinner here while the first
    // shared page loads (see the render below).
    sharedHint = null;
  } else if (references.length === 0) {
    if (shared?.coverageComplete) {
      sharedHint = SHARED_EMPTY_COPY[kind].title;
      sharedFootnote = SHARED_EMPTY_COPY[kind].footnote;
    } else {
      sharedHint = "Shared history isn't available yet. Try again shortly.";
    }
  } else if (loading) {
    // A follow-up page is in flight below rows that are already readable.
    // Says which direction it is looking, like web's list footer.
    sharedLoadingMore = true;
  }
  useEffect(
    () => () => {
      if (dimTimer.current) {
        clearTimeout(dimTimer.current);
      }
    },
    []
  );

  const muteLabel = prefs.mutedAt
    ? `Muted since ${new Date(prefs.mutedAt).toLocaleDateString()}`
    : "";
  const closeViewer = () => setViewerIndex(null);
  return (
    <ChatDetailsDrawer
      section={tab}
      header={
        <View>
          <DetailsBanner
            avatar={isDen ? null : peer?.avatarUrl}
            banner={isDen ? null : peer?.bannerUrl}
          />
          <View
            pointerEvents="none"
            style={{
              flexDirection: "row",
              alignItems: "center",
              marginTop: -48,
              gap: 12,
              paddingHorizontal: 10,
              paddingBottom: 12,
            }}
          >
            <View>
              {isDen ? (
                <DenAvatar conversation={conversation} size={72} />
              ) : (
                <UserAvatar
                  url={peer?.avatarUrl}
                  userId={peer?.id}
                  username={peer?.username}
                  size={72}
                />
              )}
              {!isDen && presence && (
                <View
                  style={{
                    position: "absolute",
                    bottom: 2,
                    right: 2,
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    borderWidth: 3,
                    borderColor: theme.containerBg,
                    backgroundColor:
                      presence === "online" ? "#16a34a" : "#f59e0b",
                  }}
                />
              )}
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <View className="flex-row items-center gap-1.5">
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  style={{
                    fontFamily: "SofiaProBold",
                    color: theme.inputText,
                    fontSize: 18,
                    flexShrink: 1,
                  }}
                >
                  {title}
                </Text>
                {!isDen && peer && (
                  <UserBadge
                    badge={peer.badge}
                    badges={peer.badges}
                    communityRoles={peer.communityMemberships}
                  />
                )}
              </View>
              <Text
                numberOfLines={2}
                style={{
                  fontFamily: "SofiaProReg",
                  fontSize: 12,
                  color: theme.dividerText,
                }}
              >
                {isDen
                  ? `${activeMembers.length} members`
                  : `@${peer?.username ?? ""}`}
                {!isDen &&
                  presence &&
                  (presence === "online" ? " · Online now" : " · Idle")}
                {muteLabel ? ` · ${muteLabel}` : ""}
              </Text>
            </View>
          </View>
        </View>
      }
      tabs={
        <ChatTabs
          value={tab}
          options={
            isDen
              ? [
                  { key: "members", label: "Members" },
                  { key: "shared", label: "Media" },
                  { key: "details", label: "Settings" },
                ]
              : [
                  { key: "details", label: "Details" },
                  { key: "shared", label: "Media" },
                ]
          }
          onChange={(option) => {
            setTab(option);
            setCursor(undefined);
          }}
        />
      }
      onClose={onClose}
      busy={busy}
      onOverlayBack={viewerIndex === null ? undefined : closeViewer}
      overlay={
        <MessageMediaViewer
          images={references.flatMap((row) => (row.url ? [row.url] : []))}
          index={viewerIndex}
          onClose={closeViewer}
        />
      }
    >
      {tab === "details" || tab === "members" ? (
        <>
          {secureMessaging &&
          isDen &&
          conversationLeft(conversation, userId) ? (
            <SavedDenHistory
              key={JSON.stringify([conversation.id, userId])}
              actor={userId}
              room={conversation.id}
              client={secureMessaging}
            />
          ) : null}
          {secureMessaging && !conversationLeft(conversation, userId) ? (
            <PrivateDevices
              membershipSeq={conversation.membershipSeq ?? 0}
              den={
                isDen &&
                conversation.ownerId &&
                conversation.membershipSeq !== undefined
                  ? {
                      owner: conversation.ownerId,
                      version: conversation.membershipSeq,
                      members: activeMembers.map((member) => member.userId),
                    }
                  : undefined
              }
              peer={isDen ? undefined : peer?.id}
              key={JSON.stringify([
                conversation.id,
                userId,
                conversation.membershipSeq,
                conversation.ownerId,
                peer?.id,
              ])}
              actor={userId}
              room={conversation.id}
            />
          ) : null}
          {isDen && tab === "members" ? (
            <>
              <DenRoster
                conversation={conversation}
                information={den}
                userId={userId}
                onChanged={onRefresh}
              />
              {conversationLeft(conversation, userId) ? (
                <Text
                  style={{
                    color: theme.dividerText,
                    fontFamily: "SofiaProReg",
                    fontSize: 13,
                  }}
                >
                  You left this den
                </Text>
              ) : null}
              {conversationLeft(conversation, userId) ? null : (
                <StatusActionButton label="Leave den" onPress={handleLeave} />
              )}
            </>
          ) : null}
        </>
      ) : null}
      {tab === "details" ? (
        <>
          {isDen && den ? (
            <DenSettings
              conversation={conversation}
              information={den}
              onChanged={onRefresh}
              onDissolved={() => {
                onClose();
                router.replace("/messages");
              }}
            />
          ) : null}
          <ChatSettingsGroup>
            {!isDen && peer && (
              <ChatSetting
                first
                icon={UserRound}
                label="View profile"
                subtitle={`@${peer.username}`}
                onPress={() => {
                  onClose();
                  router.push(`/users/${peer.username}`);
                }}
              />
            )}
            <ChatSetting
              first={isDen || !peer}
              icon={prefs.mutedAt ? BellOff : Volume2}
              label="Mute"
              subtitle={
                muteLabel
                  ? `${muteLabel} · no unread badge`
                  : "Notifications and the unread badge"
              }
              checked={Boolean(prefs.mutedAt)}
              disabled={busy || conversationLeft(conversation, userId)}
              onPress={() => {
                void handleWritePrefs({ muted: !prefs.mutedAt });
              }}
            />
            <ChatSetting
              icon={Palette}
              label="Chat theme"
              subtitle="Colours your own messages"
              swatch={
                <Gradient3D
                  radius={10}
                  colors={[chatTheme.from, chatTheme.to]}
                  shadows={sentBubbleShadows(chatTheme)}
                  style={{ height: 20, width: 20 }}
                />
              }
              value={chatTheme.label}
              expanded={themeOpen}
              onPress={() => setThemeOpen((value) => !value)}
            />
            {themeOpen ? (
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 8,
                  padding: 8,
                }}
              >
                {CONVERSATION_THEMES.map((option) => (
                  <Pressable
                    disabled={busy || conversationLeft(conversation, userId)}
                    accessibilityRole="radio"
                    accessibilityLabel={`${option.label} theme`}
                    accessibilityState={{
                      checked: chatTheme.key === option.key,
                      disabled: busy || conversationLeft(conversation, userId),
                    }}
                    key={option.key}
                    onPress={() => {
                      void handleWritePrefs({ themeKey: option.key });
                    }}
                    style={{ alignItems: "center", gap: 6, width: "30%" }}
                  >
                    <Gradient3D
                      colors={[option.from, option.to]}
                      shadows={sentBubbleShadows(option)}
                      radius={14}
                      style={{ height: 44, width: 64 }}
                    >
                      {chatTheme.key === option.key && (
                        <Check size={19} strokeWidth={3} color="#fff" />
                      )}
                    </Gradient3D>
                    <Text
                      style={{
                        color: theme.inputText,
                        fontFamily: "SofiaProReg",
                        fontSize: 12,
                      }}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <ChatSetting
              icon={Wallpaper}
              label="Chat wallpaper"
              subtitle={
                isDen && !den?.canManage
                  ? "Shared den wallpaper · managed by owners and elders"
                  : "Sits behind both sides' messages"
              }
              swatch={
                <View
                  style={{
                    height: 20,
                    width: 20,
                    borderRadius: 10,
                    overflow: "hidden",
                    backgroundColor: theme.containerBg,
                    borderColor: theme.cardBorder,
                    borderWidth: 1,
                  }}
                >
                  {!prefs.wallpaperMediaId &&
                    prefs.wallpaperKey === "doodle" && (
                      <Image
                        source={chatDoodle}
                        style={{ height: 20, width: 20 }}
                      />
                    )}
                </View>
              }
              value={prefs.wallpaperMediaId ? "Custom" : wallpaperName}
              expanded={wallpaperOpen}
              onPress={() => setWallpaperOpen((value) => !value)}
            />
            {wallpaperOpen ? (
              <View className="gap-3 p-2">
                <View style={{ flexDirection: "row", gap: 12 }}>
                  {[null, "doodle"].map((key) => (
                    <Pressable
                      disabled={
                        busy ||
                        conversationLeft(conversation, userId) ||
                        (isDen && !den?.canManage)
                      }
                      accessibilityRole="radio"
                      accessibilityLabel={
                        key ? "Doodle wallpaper" : "No wallpaper"
                      }
                      accessibilityState={{
                        checked:
                          !prefs.wallpaperMediaId &&
                          (prefs.wallpaperKey ?? null) === key,
                        disabled:
                          busy ||
                          conversationLeft(conversation, userId) ||
                          (isDen && !den?.canManage),
                      }}
                      key={key ?? "none"}
                      onPress={() => {
                        void handleWritePrefs({ wallpaperKey: key });
                      }}
                      style={{ alignItems: "center", gap: 6, width: 100 }}
                    >
                      <View
                        style={{
                          backgroundColor: theme.containerBg,
                          borderColor: theme.dividerLine,
                          borderRadius: 12,
                          borderWidth: 1,
                          height: 70,
                          overflow: "hidden",
                          width: 100,
                        }}
                      >
                        {key ? (
                          <Image
                            source={chatDoodle}
                            style={{ height: 70, width: 100 }}
                          />
                        ) : null}
                      </View>
                      <Text
                        style={{
                          color: theme.inputText,
                          fontFamily: "SofiaProReg",
                          fontSize: 13,
                        }}
                      >
                        {key ? "Doodle" : "None"}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <StatusActionButton
                  label="Upload wallpaper"
                  onPress={handleUploadWallpaper}
                  disabled={
                    busy ||
                    conversationLeft(conversation, userId) ||
                    (isDen && !den?.canManage)
                  }
                />
                {prefs.wallpaperMediaId ? (
                  <StatusActionButton
                    label="Remove wallpaper"
                    onPress={handleRemoveWallpaper}
                    disabled={
                      busy ||
                      conversationLeft(conversation, userId) ||
                      (isDen && !den?.canManage)
                    }
                  />
                ) : null}
                {prefs.wallpaperKey || prefs.wallpaperMediaId ? (
                  <>
                    <Text
                      style={{
                        color: theme.dividerText,
                        fontFamily: "SofiaProMed",
                        fontSize: 13,
                      }}
                    >
                      Dim · {Math.round(dim)}%
                    </Text>
                    <Host
                      style={{ height: 40, width: "100%" }}
                      colorScheme={isDark ? "dark" : "light"}
                    >
                      <Slider
                        min={0}
                        max={100}
                        step={1}
                        value={dim}
                        onValueChange={handleDim}
                        disabled={
                          busy ||
                          conversationLeft(conversation, userId) ||
                          (isDen && !den?.canManage)
                        }
                      />
                    </Host>
                  </>
                ) : null}
              </View>
            ) : null}
            <NativeChatLifecycleTools conversation={conversation} />
            {!isDen && peer ? (
              <>
                {blocking && peer ? (
                  <BlockDialog
                    model={blockPresentation(peer, "block")}
                    busy={busy}
                    error={error}
                    cancel={() => setBlocking(false)}
                    confirm={() => {
                      void blockPeer();
                    }}
                  />
                ) : null}
                {reporting && peer ? (
                  <SafetyDialog
                    target={{
                      kind: "account",
                      id: peer.id,
                      label: `@${peer.username}`,
                      account: peer,
                      authorId: peer.id,
                    }}
                    close={() => setReporting(false)}
                  />
                ) : null}
                <ChatSetting
                  icon={Ban}
                  label="Block"
                  destructive
                  arrow={false}
                  subtitle="Stop messages both ways"
                  disabled={busy}
                  onPress={() => handleSafetyAction("Block")}
                />
                <ChatSetting
                  icon={Flag}
                  label="Report"
                  destructive
                  arrow={false}
                  subtitle="Report account without sharing messages"
                  disabled={busy}
                  onPress={() => handleSafetyAction("Report")}
                />
              </>
            ) : null}
          </ChatSettingsGroup>
        </>
      ) : null}
      {tab === "shared" ? (
        <>
          <ChatTabs<"media" | "post" | "link">
            value={kind}
            options={[
              { key: "media", label: "Media" },
              { key: "post", label: "Posts" },
              { key: "link", label: "Links" },
            ]}
            onChange={(option) => {
              setKind(option);
              setCursor(undefined);
              setReferences([]);
            }}
          />
          {loading && references.length === 0 ? (
            <ConversationListSkeleton rows={3} label="Loading shared items" />
          ) : null}
          {sharedHint ? (
            <Text
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 13,
              }}
            >
              {sharedHint}
            </Text>
          ) : null}
          {sharedFootnote ? (
            <Text
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 12,
              }}
            >
              {sharedFootnote}
            </Text>
          ) : null}
          <View
            style={{
              flexDirection: kind === "media" ? "row" : "column",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            {references.map((reference) => (
              <Pressable
                accessibilityLabel={reference.label}
                accessibilityRole={kind === "link" ? "link" : "button"}
                key={reference.key}
                onPress={() => handleOpenReference(reference)}
                style={{
                  backgroundColor: panel.background,
                  borderRadius: 12,
                  overflow: "hidden",
                  padding: kind === "media" ? 0 : 10,
                  width: kind === "media" ? "31%" : "100%",
                }}
              >
                {reference.postId ? (
                  <MessagePostPreview
                    key={reference.postId}
                    postId={reference.postId}
                  />
                ) : null}
                {kind === "media" && reference.url ? (
                  <View>
                    <MessageImage
                      source={reference.url}
                      style={{ aspectRatio: 1, width: "100%" }}
                    />
                    {reference.gif ? (
                      <View
                        style={{
                          backgroundColor: "#00000099",
                          borderRadius: 6,
                          bottom: 6,
                          left: 6,
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          position: "absolute",
                        }}
                      >
                        <Text
                          style={{
                            color: "#ffffff",
                            fontFamily: "SofiaProBold",
                            fontSize: 12,
                          }}
                        >
                          GIF
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <Text
                    numberOfLines={2}
                    style={{
                      color: theme.inputText,
                      fontFamily: "SofiaProReg",
                    }}
                  >
                    {reference.label}
                  </Text>
                )}
              </Pressable>
            ))}
          </View>
          {sharedLoadingMore ? (
            <Text
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 12,
              }}
            >
              {`Looking further back for older ${SHARED_FOOTER_NOUN[kind]}…`}
            </Text>
          ) : null}
          {shared?.nextCursor ? (
            <StatusActionButton
              label="More shared items"
              onPress={() => setCursor(shared.nextCursor ?? undefined)}
              disabled={loading}
            />
          ) : null}
        </>
      ) : null}
      {denError ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: theme.dividerText }}>
            {denError}
          </Text>
          <StatusActionButton
            label="Retry den details"
            onPress={() => setDenRevision((value) => value + 1)}
          />
        </View>
      ) : null}
      {error ? (
        <View style={{ gap: 8 }}>
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.destructive,
              fontFamily: "SofiaProReg",
              fontSize: 13,
            }}
          >
            {error}
          </Text>
          {tab === "shared" ? (
            <SettingsButton
              label="Retry shared items"
              onPress={() => setSharedRevision((value) => value + 1)}
              size="sm"
              tone="gray"
            />
          ) : null}
        </View>
      ) : null}
    </ChatDetailsDrawer>
  );
}
