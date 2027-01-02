import type {
  BubbleEntranceRegistry,
  MessageReactionSummary,
} from "@asm/messages";
// One transcript row: the bubble, its media album, its reply quote, and the
// receipt. Ported from apps/web/src/components/messages/message-bubble.tsx and
// message-media-album.tsx.
//
// The visual language is web's: `.bubble-sent` is a theme-driven gradient with a
// dual border, `.bubble-received` is a neutral surface with a translucent top-lit
// wash, and a run of messages from one sender interlocks through four corner radii
// so the block reads as one paragraph (see message-bubble-shape.ts).
//
// Row height is measured, not estimated. A FlatList has to know how tall a row is
// before it renders it, and a bubble containing a photo has no predictable height
// until the photo reports its intrinsic size, so the row reports it through
// onLayout. Without that a long album scrolls to the wrong place.
import {
  sharedPostTarget,
  formatViewOnceSeenAt,
  isViewOnceUnavailable,
} from "@asm/messages";
import { isStickerMessagePayload } from "@asm/messages/payload";
import { randomUUID } from "expo-crypto";
import { File, Directory, Paths } from "expo-file-system";
import { Image as ExpoImage } from "expo-image";
import { useFocusEffect } from "expo-router";
import * as Sharing from "expo-sharing";
import { Loader2, Download, Eye, FileText, X } from "lucide-react-native";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { authClient } from "@/features/auth/lib/auth-client";
import { sentBubbleShadows } from "@/features/messages/lib/conversation-theme";
import type { ConversationTheme } from "@/features/messages/lib/conversation-theme";
import type { MessagePayload } from "@/features/messages/lib/crypto";
import {
  getMediaAttachments,
  getMediaImages,
} from "@/features/messages/lib/crypto";
import {
  albumHeightForWidth,
  albumTileFrames,
  getAlbumLayout,
  singleMessageImageHeight,
} from "@/features/messages/lib/message-album-layout";
import {
  bubbleCorners,
  bubblePosition,
  bubbleTextWidth,
  BUBBLE_PADDING_X,
  CHECK_GAP,
  CHECK_WIDTH,
} from "@/features/messages/lib/message-bubble-shape";
import type { BubbleCorners } from "@/features/messages/lib/message-bubble-shape";
import type { MessageGroupMeta } from "@/features/messages/lib/message-grouping";
import { formatReceiptStamp } from "@/features/messages/lib/message-grouping";
import { inlineMessageImage } from "@/features/messages/lib/message-image-source";
import type { MessageReceiptInfo } from "@/features/messages/lib/message-receipts";
import {
  bubbleSentStops,
  surface3d,
  panel3d,
} from "@/features/messages/lib/message-recipes";
import { deleteViewOncePhoto } from "@/features/messages/lib/view-once-client";
import { useMessagesForeground } from "@/features/messages/state/use-messages-foreground";
import { useViewOnceReceipt } from "@/features/messages/state/use-view-once-receipt";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { ChatDownload } from "./chat-download";
import { ChatVideo } from "./chat-video";
import {
  MessageBubbleEntrance,
  SoftSnapBubble,
} from "./message-bubble-entrance";
import { ChatMessageBody } from "./message-link-embed";
import { MessagePostPreview } from "./message-post-preview";
import { MessageSearchHighlight } from "./message-search-highlight";
import { MessageSendReceiptIcon } from "./message-send-receipt-icon";
import {
  DeletedBubble,
  MessageImage,
  ReceivedBubbleSurface,
  ReceiptLine,
  mediaUrl,
} from "./messages-primitives";
import { ReactionChip } from "./reaction-chip";
// oxlint-disable react/immutability -- Reanimated shared values are mutable animation handles, not React state.
import { SavableSticker } from "./savable-sticker";

// The album's rendered width. Web caps the collage at 384px; on a phone the bubble
// itself is the cap, and this is the ceiling inside it.
const ALBUM_MAX_WIDTH = 384;
const MAX_BUBBLE_WIDTH_RATIO = 0.85;
const EMPTY_REACTIONS: MessageReactionSummary[] = [];

function closeViewOnceQuietly(
  onClose: (mediaId: string, grantId: string) => Promise<void>,
  mediaId: string,
  grantId: string
): void {
  void (async () => {
    try {
      await onClose(mediaId, grantId);
    } catch {
      // The server expires abandoned grants if this best-effort close is offline.
    }
  })();
}

function ViewOncePhoto({
  canOpen,
  conversationId,
  mediaId,
  onClose,
  onOpen,
}: {
  canOpen: boolean;
  conversationId?: string;
  mediaId: string;
  onClose?: (mediaId: string, grantId: string) => Promise<void>;
  onOpen?: (
    mediaId: string,
    grantId: string,
    signal?: AbortSignal
  ) => Promise<string>;
}) {
  const insets = useSafeAreaInsets();
  const foreground = useMessagesForeground();
  const receipt = useViewOnceReceipt(conversationId, mediaId);
  const seenLabel = formatViewOnceSeenAt(receipt.data?.seenAt);
  const receiptUnavailable =
    receipt.data?.unavailable || isViewOnceUnavailable(receipt.error);
  const acknowledgedGrant = useRef<string | null>(null);
  const reduceMotion = useReducedMotion();
  const eyeScale = useSharedValue(1);
  const eyeStyle = useAnimatedStyle(() => ({
    transform: [{ scaleY: eyeScale.value }],
  }));
  useEffect(() => {
    if (foreground && !reduceMotion) {
      eyeScale.value = withSequence(
        withDelay(190, withTiming(0.14, { duration: 90 })),
        withTiming(1, { duration: 180 })
      );
    }
    return () => {
      cancelAnimation(eyeScale);
      eyeScale.value = 1;
    };
  }, [eyeScale, foreground, reduceMotion]);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [uri, setUri] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const grantIdRef = useRef<string | null>(null);
  const uriRef = useRef<string | null>(null);

  const close = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    const currentUri = uriRef.current;
    uriRef.current = null;
    if (currentUri) {
      deleteViewOncePhoto(currentUri);
    }
    setUri(null);
    setBusy(false);
    const grantId = grantIdRef.current;
    grantIdRef.current = null;
    if (grantId && onClose) {
      closeViewOnceQuietly(onClose, mediaId, grantId);
    }
  }, [mediaId, onClose]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      if (uriRef.current) {
        deleteViewOncePhoto(uriRef.current);
      }
      const grantId = grantIdRef.current;
      if (grantId && onClose) {
        closeViewOnceQuietly(onClose, mediaId, grantId);
      }
    },
    [mediaId, onClose]
  );

  useFocusEffect(useCallback(() => () => close(), [close]));
  useEffect(() => {
    if (!busy && !uri) {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        close();
      }
    });
    return () => subscription.remove();
  }, [busy, close, uri]);

  const open = useCallback(async () => {
    if (
      !canOpen ||
      !onOpen ||
      controllerRef.current ||
      busy ||
      receiptUnavailable ||
      opened ||
      unavailable
    ) {
      return;
    }
    const grantId = randomUUID();
    const controller = new AbortController();
    grantIdRef.current = grantId;
    controllerRef.current = controller;
    setBusy(true);
    setOpenError(null);
    try {
      const localUri = await onOpen(mediaId, grantId, controller.signal);
      if (controller.signal.aborted || controllerRef.current !== controller) {
        deleteViewOncePhoto(localUri);
        if (onClose) {
          closeViewOnceQuietly(onClose, mediaId, grantId);
        }
        return;
      }
      uriRef.current = localUri;
      setUri(localUri);
      setOpened(true);
    } catch (error) {
      if (grantIdRef.current === grantId) {
        grantIdRef.current = null;
      }
      const status =
        typeof error === "object" && error !== null && "status" in error
          ? error.status
          : null;
      if (status === 410 || status === 404) {
        setUnavailable(true);
      } else if (!controller.signal.aborted) {
        setOpenError("Couldn't open. Try again.");
      }
      if (onClose) {
        closeViewOnceQuietly(onClose, mediaId, grantId);
      }
    }
    if (controllerRef.current === controller) {
      controllerRef.current = null;
      setBusy(false);
    }
  }, [
    busy,
    canOpen,
    mediaId,
    onClose,
    onOpen,
    opened,
    unavailable,
    receiptUnavailable,
  ]);

  let label = "View once photo";
  if (seenLabel) {
    label = seenLabel;
  } else if (opened) {
    label = "Opened";
  } else if (unavailable || receiptUnavailable) {
    label = "No longer available";
  }
  let accessibilityLabel = label;
  if (canOpen && !seenLabel) {
    accessibilityLabel = opened ? "Opened photo" : "Open view once photo";
  }
  return (
    <>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={canOpen ? "button" : "text"}
        disabled={
          !canOpen ||
          busy ||
          opened ||
          unavailable ||
          receiptUnavailable ||
          !onOpen
        }
        onPress={open}
        style={[styles.fileCard, styles.viewOnceCard]}
      >
        {busy ? (
          <Loader2 color="#9a9a9a" size={20} />
        ) : (
          <Animated.View style={eyeStyle}>
            <Eye color="#9a9a9a" size={20} />
          </Animated.View>
        )}
        <View style={styles.viewOnceCopy}>
          <Text style={styles.fileName}>{label}</Text>
          {openError ? (
            <Text style={styles.viewOnceError}>{openError}</Text>
          ) : null}
        </View>
        {canOpen &&
        !seenLabel &&
        !opened &&
        !unavailable &&
        !receiptUnavailable &&
        !busy ? (
          <Text style={styles.viewOnceOpen}>Open</Text>
        ) : null}
      </Pressable>
      <MotionModal
        animationType="fade"
        onRequestClose={close}
        statusBarTranslucent
        transparent
        visible={Boolean(uri)}
      >
        <View style={styles.viewOnceModal}>
          {uri ? (
            <ExpoImage
              cachePolicy="none"
              onError={() => {
                setOpenError("This photo couldn't be displayed.");
                close();
              }}
              onDisplay={() => {
                const grant = grantIdRef.current;
                if (
                  grant &&
                  conversationId &&
                  acknowledgedGrant.current !== grant
                ) {
                  acknowledgedGrant.current = grant;
                  receipt.confirm(grant);
                }
              }}
              contentFit="contain"
              source={{ uri }}
              style={styles.viewOnceImage}
            />
          ) : null}
          <Pressable
            accessibilityLabel="Close photo"
            accessibilityRole="button"
            hitSlop={10}
            onPress={close}
            style={[styles.viewOnceClose, { top: insets.top + 12 }]}
          >
            <X color="#ffffff" size={21} />
          </Pressable>
        </View>
      </MotionModal>
    </>
  );
}

export interface MessageBubbleProps {
  entrances?: BubbleEntranceRegistry;
  messageId?: string;
  conversationId?: string;
  ephemeral?: boolean;
  searchJump?: number;
  deleted: boolean;
  edited: boolean;
  group: MessageGroupMeta;
  mine: boolean;
  /** Null while the row is still decrypting. */
  payload: MessagePayload | null;
  /** True when the row could not be decrypted at all. */
  failed: boolean;
  onRetry?: () => void;
  onPressImage?: (index: number) => void;
  onOpenViewOnce?: (
    mediaId: string,
    grantId: string,
    signal?: AbortSignal
  ) => Promise<string>;
  onCloseViewOnce?: (mediaId: string, grantId: string) => Promise<void>;
  onReact?: (emoji: string) => void;
  reactionPending?: boolean;
  reactions?: MessageReactionSummary[];
  /** The message this one replies to, if it is loaded. */
  replyPreview?: { senderId: string; text: string } | null;
  peerAvatarUrl?: string | null;
  receipt?: MessageReceiptInfo | null;
  theme: ConversationTheme;
  /** Fraction of the screen the bubble may occupy. */
  maxBubbleWidth: number;
  showReceipt: boolean;
  deliveryPending?: boolean;
  sentAt?: number;
  localSendStartedAt?: number;
}

function MessageBubbleInner({
  sentAt,
  messageId,
  conversationId,
  ephemeral = false,
  searchJump = 0,
  deleted,
  edited,
  failed,
  group,
  maxBubbleWidth,
  mine,
  onPressImage,
  onOpenViewOnce,
  onCloseViewOnce,
  onReact,
  reactionPending = false,
  onRetry,
  peerAvatarUrl,
  payload,
  receipt,
  replyPreview,
  reactions = EMPTY_REACTIONS,
  showReceipt,
  deliveryPending,
  localSendStartedAt,
  theme,
}: MessageBubbleProps) {
  const { isDark } = useAppTheme();
  const position = bubblePosition(group.isFirstInGroup, group.isLastInGroup);
  const corners = bubbleCorners(position, mine);

  // A deleted row keeps its slot and its tail so the transcript does not reflow
  // around a hole, but it says so rather than rendering whatever the ciphertext
  // still decrypts to.
  if (deleted) {
    return (
      <View
        style={[
          styles.row,
          mine ? styles.rowMine : styles.rowTheirs,
          { paddingTop: group.isFirstInGroup ? 9 : 5 },
        ]}
      >
        <DeletedBubble
          maxWidth={Math.round(maxBubbleWidth * MAX_BUBBLE_WIDTH_RATIO)}
          mine={mine}
        />
      </View>
    );
  }

  if (failed) {
    return (
      <View
        style={[
          styles.row,
          mine ? styles.rowMine : styles.rowTheirs,
          { paddingTop: group.isFirstInGroup ? 9 : 5 },
        ]}
      >
        <ReceivedBubbleSurface corners={corners}>
          <Text style={styles.failedText}>
            This message couldn't be decrypted.
          </Text>
          {onRetry ? (
            <Text onPress={onRetry} style={styles.retry}>
              Retry
            </Text>
          ) : null}
        </ReceivedBubbleSurface>
      </View>
    );
  }

  if (!payload) {
    return (
      <View
        style={[
          styles.row,
          mine ? styles.rowMine : styles.rowTheirs,
          { paddingTop: group.isFirstInGroup ? 9 : 5 },
        ]}
      >
        <PendingBubble mine={mine} width={Math.round(maxBubbleWidth * 0.4)} />
      </View>
    );
  }

  const mediaBody =
    payload.type === "media" && !isStickerMessagePayload(payload);
  const stamp = formatReceiptStamp(
    sentAt && Number.isFinite(sentAt) ? sentAt : (localSendStartedAt ?? null)
  );
  const inlineReceipt =
    payload.type === "text" && !sharedPostTarget(payload.content);
  const receiptLine =
    showReceipt && mine && !ephemeral && (deliveryPending || receipt) ? (
      <ReceiptLine
        at={stamp}
        inline={inlineReceipt}
        compact={!group.isLastInGroup && !mediaBody}
        label={receipt?.status ?? "sent"}
        pending={deliveryPending}
        renderIcon={
          localSendStartedAt === undefined
            ? undefined
            : (color) => (
                <MessageSendReceiptIcon
                  color={color}
                  double={Boolean(receipt && receipt.status !== "sent")}
                  pending={Boolean(deliveryPending)}
                />
              )
        }
      />
    ) : null;
  const bubbleWidth = Math.round(maxBubbleWidth * MAX_BUBBLE_WIDTH_RATIO);

  if (payload.type === "media") {
    if (isStickerMessagePayload(payload)) {
      const ratio =
        payload.width && payload.height ? payload.width / payload.height : 1;
      const stickerWidth = ratio >= 1 ? 192 : Math.max(88, 192 * ratio);
      const stickerHeight = ratio >= 1 ? Math.max(88, 192 / ratio) : 192;
      return (
        <View
          style={[
            styles.row,
            mine ? styles.rowMine : styles.rowTheirs,
            { paddingTop: group.isFirstInGroup ? 9 : 5 },
          ]}
        >
          <View style={mine ? styles.alignEnd : styles.alignStart}>
            <SavableSticker
              mediaId={payload.sticker.mediaId}
              messageId={messageId ?? ""}
              canSave={!ephemeral && Boolean(messageId)}
            >
              <MessageImage
                cachePolicy={ephemeral ? "none" : undefined}
                contentFit="contain"
                source={mediaUrl(payload.url)}
                style={{ height: stickerHeight, width: stickerWidth }}
              />
            </SavableSticker>
            <ReactionPills
              disabled={reactionPending}
              mine={mine}
              onReact={onReact}
              reactions={reactions}
            />
          </View>
          {receiptLine}
        </View>
      );
    }
    const attachments = getMediaAttachments(payload);
    const images = getMediaImages(payload);
    const photosOnly = attachments.every(
      (item) => item.kind === "image" || item.kind === "gif"
    );
    const card = surface3d(isDark);
    const width = Math.min(ALBUM_MAX_WIDTH, bubbleWidth) - 8;
    const layout = getAlbumLayout(Math.max(1, images.length));
    const height =
      images.length === 1
        ? singleMessageImageHeight(width, images[0])
        : albumHeightForWidth(layout, width);
    const frames = photosOnly ? albumTileFrames(layout, { width, height }) : [];
    const hasFooter = Boolean(
      payload.content || receiptLine || (!ephemeral && stamp)
    );
    return (
      <View
        style={[
          styles.row,
          mine ? styles.rowMine : styles.rowTheirs,
          { paddingTop: group.isFirstInGroup ? 9 : 5 },
        ]}
      >
        <View style={{ width: width + 8, maxWidth: "100%" }}>
          <View
            style={[
              corners,
              {
                backgroundColor: card.background,
                borderColor: card.border,
                boxShadow: card.shadows,
                borderWidth: 1,
                padding: 3,
              },
            ]}
          >
            {replyPreview ? (
              <View className="px-1 pt-1">
                <ReplyQuote mine={false} text={replyPreview.text} />
              </View>
            ) : null}
            <View
              style={{
                overflow: "hidden",
                gap: 3,
                borderRadius: 12,
                borderBottomLeftRadius: hasFooter ? 4 : 12,
                borderBottomRightRadius: hasFooter ? 4 : 12,
                height: photosOnly ? height : undefined,
              }}
            >
              {attachments.map((attachment, index) => {
                if (attachment.kind === "view-once") {
                  return (
                    <ViewOncePhoto
                      canOpen={!mine}
                      conversationId={conversationId}
                      key={attachment.ref}
                      mediaId={attachment.ref}
                      onClose={onCloseViewOnce}
                      onOpen={onOpenViewOnce}
                    />
                  );
                }
                const key = `${attachment.url}-${index}`;
                if (attachment.kind === "video") {
                  return (
                    <ChatVideo
                      key={key}
                      attachment={attachment}
                      ephemeral={ephemeral}
                    />
                  );
                }
                if (attachment.kind === "file") {
                  return (
                    <MessageFileAttachment key={key} attachment={attachment} />
                  );
                }
                const frame = frames[index];
                const imageIndex = photosOnly
                  ? index
                  : attachments
                      .slice(0, index)
                      .filter(
                        (previous) =>
                          previous.kind === "image" || previous.kind === "gif"
                      ).length;
                return (
                  <View
                    key={key}
                    style={
                      frame
                        ? [
                            styles.albumTile,
                            {
                              height: frame.height,
                              left: frame.x,
                              top: frame.y,
                              width: frame.width,
                            },
                          ]
                        : styles.mixedImageFrame
                    }
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        attachment.kind === "gif" ? "Open GIF" : "Open image"
                      }
                      onPress={() => onPressImage?.(imageIndex)}
                      style={StyleSheet.absoluteFill}
                    >
                      <MessageImage
                        cachePolicy={ephemeral ? "none" : undefined}
                        contentFit={
                          photosOnly && images.length > 1 ? "cover" : "contain"
                        }
                        source={mediaUrl(
                          ephemeral
                            ? attachment.url
                            : inlineMessageImage(
                                attachment.url,
                                attachment.width,
                                attachment.kind
                              )
                        )}
                        style={StyleSheet.absoluteFill}
                      />
                    </Pressable>
                    <ChatDownload
                      attachment={attachment}
                      ephemeral={ephemeral}
                    />
                  </View>
                );
              })}
              <MessageSearchHighlight jump={searchJump} />
            </View>
            {hasFooter ? (
              <View className="gap-1 px-2 py-1.5">
                {payload.content ? (
                  <Text
                    className="font-sofiaProSoft text-[14px] leading-5"
                    style={{
                      color: isDark ? "#eee" : "#202020",
                      flexShrink: 1,
                    }}
                  >
                    {payload.content}
                  </Text>
                ) : null}
                {receiptLine}
                {!receiptLine && stamp && !ephemeral ? (
                  <Text
                    className="font-sofiaProSoftMed self-end text-[11px] tabular-nums"
                    style={{ color: isDark ? "#bbb" : "#646464" }}
                  >
                    {stamp}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
          <ReactionPills
            disabled={reactionPending}
            mine={mine}
            onReact={onReact}
            reactions={reactions}
          />
        </View>
      </View>
    );
  }

  if (payload.type === "post") {
    return (
      <View
        style={[
          styles.row,
          mine ? styles.rowMine : styles.rowTheirs,
          { paddingTop: group.isFirstInGroup ? 9 : 5 },
        ]}
      >
        <View style={{ maxWidth: bubbleWidth }}>
          <SentOrReceived
            standalone={!payload.content?.trim()}
            searchJump={searchJump}
            corners={corners}
            maxWidth={bubbleWidth}
            mine={mine}
            theme={theme}
          >
            {payload.content?.trim() ? (
              <Text
                style={[
                  styles.sharedLabel,
                  { color: mine || isDark ? "#ffffff" : "#202020" },
                ]}
              >
                {payload.content.trim()}
              </Text>
            ) : null}
            <View style={{ width: bubbleWidth - 28 }}>
              <MessagePostPreview
                key={payload.postId}
                postId={payload.postId}
              />
            </View>
          </SentOrReceived>
          <ReactionPills
            disabled={reactionPending}
            mine={mine}
            onReact={onReact}
            reactions={reactions}
          />
        </View>
        {receiptLine}
      </View>
    );
  }

  const target = sharedPostTarget(payload.content);
  const besideCheck = Boolean(
    inlineReceipt && receiptLine && !group.isLastInGroup
  );
  const textWidth = bubbleTextWidth(bubbleWidth, mine, besideCheck);
  return (
    <View
      style={[
        styles.row,
        mine ? styles.rowMine : styles.rowTheirs,
        { paddingTop: group.isFirstInGroup ? 9 : 5 },
      ]}
    >
      <View style={{ maxWidth: bubbleWidth }}>
        <View>
          {!mine && group.isLastInGroup ? (
            <View style={styles.peerAvatar}>
              <UserAvatar size={28} url={peerAvatarUrl ?? null} />
            </View>
          ) : null}
          <SentOrReceived
            standalone={Boolean(
              target && !target.caption.trim() && !replyPreview && !edited
            )}
            searchJump={searchJump}
            corners={corners}
            maxWidth={bubbleWidth}
            mine={mine}
            theme={theme}
          >
            {replyPreview ? (
              <ReplyQuote mine={mine} text={replyPreview.text} />
            ) : null}
            <View style={besideCheck ? styles.compactLine : undefined}>
              <View style={{ maxWidth: textWidth }}>
                <ChatMessageBody
                  mine={mine}
                  width={textWidth}
                  content={payload.content}
                  style={[
                    mine ? styles.textMine : styles.textTheirs,
                    !mine && { color: isDark ? "#eeeeee" : "#202020" },
                  ]}
                />
                {edited ? (
                  <Text style={[styles.edited, mine && styles.editedMine]}>
                    edited
                  </Text>
                ) : null}
              </View>
              {besideCheck ? (
                <View style={{ width: CHECK_WIDTH }}>{receiptLine}</View>
              ) : null}
            </View>
            {inlineReceipt && !besideCheck ? receiptLine : null}
          </SentOrReceived>
        </View>
        <ReactionPills
          disabled={reactionPending}
          mine={mine}
          onReact={onReact}
          reactions={reactions}
        />
      </View>
      {inlineReceipt ? null : receiptLine}
    </View>
  );
}

function ReactionPills({
  mine,
  disabled = false,
  onReact,
  reactions,
}: {
  mine: boolean;
  disabled?: boolean;
  onReact?: (emoji: string) => void;
  reactions: MessageReactionSummary[];
}) {
  if (!onReact || !reactions.length) {
    return null;
  }
  return (
    <View
      className="mt-1.5 max-w-full flex-row flex-wrap gap-1.5"
      style={{ justifyContent: mine ? "flex-end" : "flex-start" }}
    >
      {reactions.map((reaction) => (
        <ReactionChip
          key={reaction.emoji}
          emoji={reaction.emoji}
          count={reaction.count}
          selected={reaction.reactedByMe}
          disabled={disabled}
          onPress={() => onReact(reaction.emoji)}
        />
      ))}
    </View>
  );
}

function MessageFileAttachment({
  attachment,
}: {
  attachment: Extract<
    ReturnType<typeof getMediaAttachments>[number],
    { kind: "file" }
  >;
}) {
  const { isDark } = useAppTheme();
  const [busy, setBusy] = useState(false);
  const openFile = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      await downloadAndShareMessageFile(attachment.url, attachment.filename);
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Please try again.",
        title: "Couldn't open file",
        variant: "destructive",
      });
    }
    setBusy(false);
  }, [attachment.filename, attachment.url, busy]);
  return (
    <Pressable
      accessibilityLabel={`Open ${attachment.filename}`}
      accessibilityRole="button"
      disabled={busy}
      onPress={openFile}
      style={styles.fileCard}
    >
      <View style={styles.fileIcon}>
        <FileText color="#85858b" size={20} />
      </View>
      <View style={styles.fileTextWrap}>
        <Text
          numberOfLines={1}
          style={[styles.fileName, { color: isDark ? "#ffffff" : "#2a2a2a" }]}
        >
          {attachment.filename}
        </Text>
        <Text style={styles.fileSize}>
          {formatMessageFileSize(attachment.bytes)}
        </Text>
      </View>
      <Download color="#85858b" size={17} />
    </Pressable>
  );
}

async function downloadAndShareMessageFile(
  messageMediaUrl: string,
  filename: string
): Promise<void> {
  const mediaId = /^\/api\/media\/(?<id>[A-Za-z0-9_-]+)(?:\/|$)/u.exec(
    messageMediaUrl
  )?.groups?.id;
  if (!mediaId) {
    throw new Error("This file is unavailable.");
  }
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("File sharing is unavailable on this device.");
  }
  const directory = new Directory(Paths.cache, "message-attachments");
  directory.create({ idempotent: true, intermediates: true });
  const safeName = filename.replaceAll(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
  const file = new File(directory, `${Date.now()}-${safeName || "attachment"}`);
  const cookie = await authClient.getCookie();
  await File.downloadFileAsync(
    `${getApiBaseUrl()}/api/media/download/${mediaId}`,
    file,
    {
      headers: cookie ? { Cookie: cookie } : undefined,
      idempotent: true,
    }
  );
  await Sharing.shareAsync(file.uri, {
    dialogTitle: filename,
    mimeType: "application/octet-stream",
  });
}

function formatMessageFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) {
    return "File";
  }
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ReadyMessageBubble(props: MessageBubbleProps) {
  const { entrances, localSendStartedAt, messageId } = props;
  // oxlint-disable-next-line react/hook-use-state -- Snapshot once per mount; consuming eligibility must not change this rendered entrance.
  const [entering] = useState(() => {
    if (localSendStartedAt !== undefined) {
      return Date.now() - localSendStartedAt <= 350 ? "soft-snap" : null;
    }
    return messageId && entrances?.isPending(messageId) ? "standard" : null;
  });
  useLayoutEffect(() => {
    if (messageId && !props.deliveryPending) {
      entrances?.consume(messageId);
    }
  }, [entrances, messageId, props.deliveryPending]);
  const bubble = <MessageBubbleInner {...props} />;
  if (entering === "soft-snap") {
    return <SoftSnapBubble>{bubble}</SoftSnapBubble>;
  }
  return entering === "standard" ? (
    <MessageBubbleEntrance
      mine={props.mine}
      media={props.payload?.type !== "text"}
    >
      {bubble}
    </MessageBubbleEntrance>
  ) : (
    bubble
  );
}

function MessageBubbleWithEntrance(props: MessageBubbleProps) {
  return props.payload && !props.deleted && !props.failed ? (
    <ReadyMessageBubble key={props.messageId} {...props} />
  ) : (
    <MessageBubbleInner {...props} />
  );
}

// Memoized because a transcript re-renders as each decrypted row lands; without it
// a 30-row page would re-render all 30 bubbles for every row that arrives.
export const MessageBubble = memo(MessageBubbleWithEntrance);
MessageBubble.displayName = "MessageBubble";

/**
 * The bubble box. A sent bubble is a theme gradient with the dual border from
 * `.bubble-sent`; a received bubble is the neutral recipe. Both are drawn with the
 * gradient as an absolute child, because RN paints an inset shadow over the
 * element's own background and a gradient child would erase the lip.
 */
function SentOrReceived({
  standalone,
  searchJump,
  children,
  corners,
  maxWidth,
  mine,
  theme,
}: {
  standalone: boolean;
  searchJump: number;
  children: React.ReactNode;
  corners: BubbleCorners;
  maxWidth: number;
  mine: boolean;
  theme: ConversationTheme;
}) {
  if (standalone) {
    return (
      <View style={{ maxWidth }}>
        {children}
        <MessageSearchHighlight jump={searchJump} />
      </View>
    );
  }
  if (!mine) {
    return (
      <ReceivedBubbleSurface
        corners={corners}
        style={{ maxWidth, overflow: "hidden" }}
      >
        {children}
        <MessageSearchHighlight jump={searchJump} />
      </ReceivedBubbleSurface>
    );
  }
  return (
    // Gradient3D rather than a View plus a gradient child: the `.bubble-sent`
    // recipe's bright inner lip is an inset shadow, which RN paints on the
    // element's own background, so a gradient child would erase it and the
    // dual border would collapse to one ring.
    <Gradient3D
      borderRadius={corners}
      colors={bubbleSentStops(theme.from, theme.to)}
      shadows={sentBubbleShadows(theme)}
      style={[styles.bubbleMine, { maxWidth, overflow: "hidden" }]}
    >
      <View style={styles.bubbleContent}>{children}</View>
      <MessageSearchHighlight jump={searchJump} />
    </Gradient3D>
  );
}

// A fixed-height placeholder while the row decrypts. Sized like a one-line bubble
// rather than collapsed to nothing, so the transcript does not jump when the text
// arrives.
function PendingBubble({ mine, width }: { mine: boolean; width: number }) {
  const { isDark } = useAppTheme();
  const panel = panel3d(isDark);
  return (
    <View
      style={[
        styles.pending,
        mine ? styles.alignEnd : styles.alignStart,
        {
          backgroundColor: panel.background,
          boxShadow: panel.shadows,
          width,
        },
      ]}
    >
      <View
        style={[
          styles.pendingLine,
          { backgroundColor: isDark ? "#3a3a3a" : "#d9d9d9" },
        ]}
      />
      <View
        style={[
          styles.pendingLineShort,
          { backgroundColor: isDark ? "#333333" : "#e2e2e2" },
        ]}
      />
    </View>
  );
}

// The row a message's reply points at. A reserved bar plus two lines of clamped
// text; when the referenced message is not loaded the shape stays, so a bubble
// never changes height because a reply became resolvable.
export function ReplyQuote({ mine, text }: { mine: boolean; text: string }) {
  const { theme } = useAppTheme();
  return (
    <View style={[styles.quote, mine ? styles.quoteMine : styles.quoteTheirs]}>
      <View
        style={[
          styles.quoteBar,
          { backgroundColor: mine ? "#ffffff88" : "#8e8e9380" },
        ]}
      />
      <Text
        numberOfLines={2}
        style={[
          styles.quoteText,
          { color: theme.dividerText },
          mine && styles.quoteTextMine,
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  albumTile: {
    overflow: "hidden",
    position: "absolute",
  },
  alignEnd: {
    alignItems: "flex-end",
  },
  alignStart: {
    alignItems: "flex-start",
  },
  bubbleContent: {
    minWidth: 0,
    paddingHorizontal: BUBBLE_PADDING_X,
    paddingVertical: 8,
  },
  compactLine: { flexDirection: "row", alignItems: "flex-end", gap: CHECK_GAP },
  bubbleMine: {
    alignItems: "stretch",
    borderRadius: 16,
  },
  edited: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontStyle: "italic",
    marginTop: 2,
    opacity: 0.7,
  },
  editedMine: {
    color: "#ffffffcc",
  },
  failedText: {
    color: "#8e8e93",
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontStyle: "italic",
  },
  fileCard: {
    alignItems: "center",
    backgroundColor: "rgba(127, 127, 127, 0.10)",
    borderColor: "rgba(127, 127, 127, 0.18)",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 11,
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 9,
    width: "100%",
  },
  fileIcon: {
    alignItems: "center",
    backgroundColor: "rgba(127, 127, 127, 0.12)",
    borderRadius: 10,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  fileName: {
    color: "#2a2a2a",
    flexShrink: 1,
    fontFamily: "SofiaProMed",
    fontSize: 13,
  },
  fileSize: {
    color: "#7b7b80",
    fontFamily: "SofiaProReg",
    fontSize: 11,
    marginTop: 2,
  },
  fileTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  mixedImageFrame: {
    aspectRatio: 1.25,
    backgroundColor: "rgba(0,0,0,0.08)",
    borderRadius: 14,
    overflow: "hidden",
    width: "100%",
  },
  peerAvatar: {
    bottom: 0,
    left: -36,
    position: "absolute",
  },
  pending: {
    borderRadius: 16,
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  pendingLine: {
    borderRadius: 4,
    height: 10,
    width: "100%",
  },
  pendingLineShort: {
    borderRadius: 4,
    height: 10,
    width: "60%",
  },
  quote: {
    borderRadius: 8,
    flexDirection: "row",
    gap: 8,
    marginBottom: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  quoteBar: {
    borderRadius: 2,
    width: 3,
  },
  quoteMine: {
    backgroundColor: "#00000033",
  },
  quoteText: {
    color: "#646464",
    flexShrink: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  quoteTextMine: {
    color: "#ffffffe0",
  },
  quoteTheirs: {
    backgroundColor: "#8e8e931f",
  },
  retry: {
    color: "#f66b15",
    fontFamily: "SofiaProMed",
    fontSize: 13,
    marginTop: 4,
  },
  row: {
    flexDirection: "column",
    paddingHorizontal: 16,
  },
  rowMine: {
    alignItems: "flex-end",
  },
  rowTheirs: {
    alignItems: "flex-start",
    paddingLeft: 52,
  },
  sharedLabel: {
    marginBottom: 6,
    fontFamily: "SofiaProReg",
    fontSize: 14,
  },
  textMine: {
    color: "#ffffff",
    fontFamily: "SofiaProReg",
    fontSize: 14,
  },
  textTheirs: {
    color: "#202020",
    fontFamily: "SofiaProReg",
    fontSize: 14,
  },
  viewOnceCard: {
    minHeight: 66,
  },
  viewOnceClose: {
    alignItems: "center",
    backgroundColor: "#00000099",
    borderRadius: 9999,
    height: 40,
    justifyContent: "center",
    position: "absolute",
    right: 16,
    width: 40,
  },
  viewOnceCopy: {
    flex: 1,
    minWidth: 0,
  },
  viewOnceError: {
    color: "#c2410c",
    fontFamily: "SofiaProReg",
    fontSize: 11,
    marginTop: 2,
  },
  viewOnceImage: {
    height: "100%",
    width: "100%",
  },
  viewOnceModal: {
    alignItems: "center",
    backgroundColor: "#000000",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  viewOnceOpen: {
    color: "#8a8a8f",
    fontFamily: "SofiaProMed",
    fontSize: 11,
  },
});
