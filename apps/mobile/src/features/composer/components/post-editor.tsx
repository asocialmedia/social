import {
  blueskyDeliveryMessage,
  blueskyThread,
} from "@asm/protocols/contracts";
import { lemmyShareContent } from "@asm/ui/lib/lemmy-share";
import { useRouter } from "expo-router";
import {
  Camera,
  Clapperboard,
  FileAudio,
  GripVertical,
  ImageIcon,
  MoreHorizontal,
  Video,
  X,
} from "lucide-react-native";
import type { ComponentType } from "react";
import { useMemo, useRef, useState } from "react";
import type { ViewInstance } from "react-native";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  UserAvatar,
  useViewerAvatarUrl,
} from "@/components/avatar/user-avatar";
import { AnimatedWordCounter } from "@/components/feedback/animated-word-counter";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { GifPicker } from "@/components/media/gif-picker";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import {
  APPLE_PANEL_TOKENS,
  btnSurface,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
  orangeSurfaceShadows,
  premiumInput,
  pressedPill,
  themeText,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { HNStoryCard } from "@/features/feed/components/post-embeds";
import { WorldShareCard } from "@/features/feed/components/world-share-card";
import { revealPublishedPost } from "@/features/feed/state/publish-reveal";
import { recordExternalResponse } from "@/features/feed/state/use-external-interactions";
import { MAX_POST_ATTACHMENTS } from "@/features/media-upload/lib/upload-policy";
import {
  attachmentActions,
  scopeReadiness,
  useScopeAttachments,
} from "@/features/media-upload/state/attachment-store";
import type { PickedMedia } from "@/features/media-upload/state/attachment-store";
import { blueskyConnectionSchema } from "@/features/network/lib/bluesky-connection";
import { networkRequest } from "@/features/network/lib/network-api";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import { useProfileMediaCropper } from "@/features/profile/components/profile-media-cropper";
import { getApiBaseUrl } from "@/lib/network/api-env";
import {
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

import {
  composerPublishContext,
  hasFleetContent,
  removeHnStory,
  removeWorldStory,
} from "../lib/composer-context";
import { gustRelations } from "../lib/gust-options";
import {
  activeTrigger,
  applySuggestion,
  collectRelations,
} from "../lib/inline-relations";
import type { ActiveTrigger } from "../lib/inline-relations";
import { mediaLockReason } from "../lib/media-lock-reasons";
import {
  downloadGif,
  pickAudioFile,
  pickPhotosAndVideos,
} from "../lib/pick-media";
import type { KlipyGif } from "../lib/pick-media";
import { newIdempotencyKey, publishPost } from "../lib/publish-api";
import { clearStoredHnShare, useComposerStore } from "../state/composer-store";
import {
  clearGustOptions,
  flushGustAlt,
  useGustOptions,
} from "../state/gust-options-store";
import { AltTextPanel } from "./alt-text-panel";
import { AttachmentTile } from "./attachment-tile";
// Native port of web's PostEditor (components/posts/editor/post-editor.tsx),
// modal variant. Top to bottom:
//   Respond banner (when responding) ->
//   [48px squircle avatar | premium-input caption ("What's crack-a-lackin'?"
//   or "Add a caption for your gust..."), @/# suggestions, inline GIF
//   picker, gust caption counter, n/10 capacity chip, attachment tiles, alt
//   editor, toolbar: Photos & Videos + "..." (GIFs, Audio Files) on the left,
//   Fleets/Gust toggle + Fleet/Gust publish on the right]
//
// Media rules come from web's createMediaTypeGate (audio/GIF exclusive,
// images+videos mix, 10 max, gusts take one video) with web's toasts.
// Publishing is gated like web (text or publishable media; nothing
// uploading; nothing errored; gust caption within limits) and posts through
// POST /api/posts with an idempotency key, so a retried publish can never
// double-post.
import { BlueskyCrosspost } from "./bluesky-crosspost";
import { CommunityContextPreview } from "./community-context-preview";
import { ComposerLinkPreviews } from "./composer-link-previews";
import { ComposerTray, dismiss, reflow, reveal } from "./composer-motion";
import { GustEditor } from "./gust-editor";
import { InlineSuggestions } from "./inline-suggestions";
import { PostCaptionInput } from "./post-caption-input";
import { ResponsePreview } from "./response-preview";

export const POST_SCOPE = "post";

const GUST_CAPTION_MAX_WORDS = 150;
const GUST_CAPTION_MAX_CHARS = 900;
const MORE_MENU_WIDTH = 176;
const MORE_MENU_HEIGHT = 86;
const MORE_SIDE_OFFSET = 4;
const MORE_EDGE_MARGIN = 8;

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const mediaChoices = [
  { source: "camera", label: "Camera", icon: Camera },
  { source: "image", label: "Image", icon: ImageIcon },
  { source: "video", label: "Video", icon: Video },
] as const;

function PostMediaChoices({
  videoOnly,
  onSelect,
  onClose,
}: {
  videoOnly: boolean;
  onSelect: (source: (typeof mediaChoices)[number]["source"]) => void;
  onClose: () => void;
}) {
  const { isDark } = useAppTheme();
  const panel = isDark ? APPLE_PANEL_TOKENS.dark : APPLE_PANEL_TOKENS.light;
  const button = btnSurface(isDark);
  return (
    <View
      className="my-2 flex-row items-center gap-2 rounded-2xl border p-2"
      style={{
        backgroundColor: panel.background,
        borderColor: panel.border,
        boxShadow: panel.shadows,
      }}
    >
      {mediaChoices.map(({ source, label, icon: Icon }) =>
        videoOnly && source === "image" ? null : (
          <Pressable
            key={source}
            accessibilityRole="button"
            accessibilityLabel={label}
            className="min-w-0 flex-1"
            onPress={() => onSelect(source)}
          >
            {({ pressed }) => {
              const recipe = pressed ? button.pressed : button.resting;
              return (
                <Gradient3D
                  radius={12}
                  colors={recipe.colors}
                  shadows={recipe.shadows}
                  style={{
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: 60,
                    gap: 4,
                  }}
                >
                  <Icon size={18} color={recipe.text} />
                  <Text
                    style={{
                      fontFamily: "SofiaProMed",
                      fontSize: 12,
                      color: recipe.text,
                    }}
                  >
                    {label}
                  </Text>
                </Gradient3D>
              );
            }}
          </Pressable>
        )
      )}
      <IconButton3D
        icon={X}
        accessibilityLabel="Close media options"
        size={32}
        onPress={onClose}
      />
    </View>
  );
}

// Toolbar pill (`pill-3d-hover`): icon-only on phones, like web below md.
// A lockReason keeps the pill tappable so the tap can explain itself with
// the web tooltip's copy (native has no hover): the pill stays dimmed and
// reports disabled to assistive tech, with the reason as its hint.
function ToolbarButton({
  active = false,
  disabled = false,
  icon: Icon,
  label,
  lockReason = null,
  onPress,
}: {
  active?: boolean;
  disabled?: boolean;
  icon: ComponentType<{ color?: string; size?: number }>;
  label: string;
  lockReason?: string | null;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const pressedTone = pressedPill(isDark);
  const locked = lockReason !== null;
  return (
    <Pressable
      accessibilityHint={locked ? lockReason : undefined}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || locked }}
      disabled={disabled}
      hitSlop={4}
      onPress={() => {
        if (locked) {
          toast({
            description: lockReason,
            title: "Not allowed with this media",
          });
          return;
        }
        onPress();
      }}
      style={(disabled || locked) && styles.disabled}
    >
      {({ pressed }) => {
        let iconColor: string = active ? "#f66b15" : text.muted;
        if (pressed) {
          iconColor = pressedTone.color;
        }
        return (
          <View style={[styles.toolButton, pressed && styles.pressed]}>
            {pressed ? (
              <Gradient3D
                colors={pressedTone.gradient}
                shadows={pressedTone.shadows}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <Icon color={iconColor} size={18} />
          </View>
        );
      }}
    </Pressable>
  );
}

function ModeToggle({
  disabled,
  isGust,
  onChange,
}: {
  disabled: boolean;
  isGust: boolean;
  onChange: (gust: boolean) => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const segment = (gust: boolean, label: string) => {
    const active = gust === isGust;
    const content = (
      <Text
        style={[styles.segmentText, { color: active ? "#ffffff" : text.muted }]}
      >
        {label}
      </Text>
    );
    return (
      <Pressable
        accessibilityLabel={gust ? "Create a gust" : "Create a fleet post"}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected: active }}
        disabled={disabled}
        onPress={() => onChange(gust)}
      >
        {active ? (
          <Gradient3D
            colors={ORANGE_GRADIENT}
            shadows={orangeSurfaceShadows(isDark)}
            style={styles.segment}
          >
            {content}
          </Gradient3D>
        ) : (
          <View style={styles.segment}>{content}</View>
        )}
      </Pressable>
    );
  };
  return (
    <View
      style={[
        styles.toggle,
        {
          backgroundColor: isDark ? "#232323" : "#f9f9f9",
          borderColor: isDark
            ? "rgba(255, 255, 255, 0.1)"
            : "rgba(0, 0, 0, 0.1)",
        },
        disabled && styles.disabled,
      ]}
    >
      {segment(false, "Fleets")}
      {segment(true, "Gust")}
    </View>
  );
}

function PublishButton({
  disabled,
  label,
  loading,
  onPress,
}: {
  disabled: boolean;
  label: string;
  loading: boolean;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled }}
      disabled={disabled || loading}
      onPress={onPress}
      style={(disabled || loading) && styles.dimmed}
    >
      {({ pressed }) => {
        let shadows = isDark
          ? LOGIN_BUTTON_SHADOWS
          : LOGIN_BUTTON_SHADOWS_LIGHT;
        if (pressed) {
          shadows = isDark
            ? LOGIN_BUTTON_PRESSED_SHADOWS
            : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT;
        }
        return (
          <Gradient3D
            colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
            shadows={shadows}
            style={[styles.publish, pressed && styles.pressed]}
          >
            {loading ? <Spinner3D size={14} /> : null}
            <Text style={styles.publishText}>{label}</Text>
          </Gradient3D>
        );
      }}
    </Pressable>
  );
}

export function PostEditor({
  onFocusChange,
  onPublished,
  variant = "modal",
}: {
  onFocusChange?: (focused: boolean) => void;
  onPublished?: () => void;
  // "modal" is the floating composer (ComposerModal): transparent, no edge
  // treatment, and the caption field takes focus the moment it opens. "feed"
  // is the inline row that heads the home feed's list, so it carries web's
  // edge-to-edge border/fill and must NOT autofocus - stealing focus there
  // would pop the keyboard over the feed on every visit.
  variant?: "feed" | "modal";
}) {
  const router = useRouter();
  const { isDark, theme } = useAppTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const text = themeText(isDark);
  // Aliased, not `user`: the render helpers below take a `user` of their own.
  const { user: viewer } = useSessionContext();
  // Whose feed the published post lands in: the Latest tab is keyed per viewer,
  // so the optimistic insert has to use the same id the list will read.
  const viewerId = viewer?.id;
  const viewerAvatar = useViewerAvatarUrl();
  const mode = useComposerStore((state) => state.mode);
  const setMode = useComposerStore((state) => state.setMode);
  const replyTo = useComposerStore((state) => state.replyTo);
  const clearReplyTo = useComposerStore((state) => state.clearReplyTo);
  const draft = useComposerStore((state) => state.draft);
  const setDraft = useComposerStore((state) => state.setDraft);
  const clearDraft = useComposerStore((state) => state.clearDraft);
  const attachments = useScopeAttachments(POST_SCOPE);
  const { crop, cropper } = useProfileMediaCropper();
  const editAttachment = async (item: (typeof attachments)[number]) => {
    try {
      const result = await crop(
        {
          purpose: item.purpose,
          source: {
            height: item.height,
            mimeType: item.mimeType,
            name: item.name,
            size: item.size,
            uri: item.uri,
            width: item.width,
          },
        },
        "post"
      );
      if (result) {
        attachmentActions.replace(item.localId, {
          ...result.source,
          size: result.source.size ?? 0,
        });
      }
    } catch (error) {
      toast({
        description:
          error instanceof Error ? error.message : "Try another image",
        variant: "destructive",
      });
    }
  };
  const gustVideo = attachments.find((item) => item.family === "VIDEO");
  const gustOptions = useGustOptions(gustVideo?.localId ?? "");

  const [inputHeight, setInputHeight] = useState(24);
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState({ end: 0, start: 0 });
  // A controlled selection makes the caret jump while typing on Android, so
  // it is only forced for the render right after a suggestion is inserted.
  const [forcedSelection, setForcedSelection] = useState<{
    end: number;
    start: number;
  } | null>(null);
  const [tray, setTray] = useState<"gif" | "media" | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<{
    height: number;
    width: number;
    x: number;
    y: number;
  } | null>(null);
  const moreAnchorRef = useRef<ViewInstance>(null);
  const [altTarget, setAltTarget] = useState<string | null>(null);
  // Dismissed link previews ride the publish payload so the server excludes
  // them from the stored embeds, like web's dismissedEmbedUrls.
  const [dismissedEmbedUrls, setDismissedEmbedUrls] = useState<string[]>([]);
  // The publish gate lives in the store (ComposerStatus): beginPublish is
  // synchronous, so a second tap before the re-render commits still no-ops
  // instead of firing a second POST with a stale `false`.
  const publishStatus = useComposerStore((state) => state.status);
  const beginPublish = useComposerStore((state) => state.beginPublish);
  const failPublish = useComposerStore((state) => state.failPublish);
  const resolvePublish = useComposerStore((state) => state.resolvePublish);
  const publishing = publishStatus.kind === "publishing";
  // One key per composed post, reused across retries of that post.
  const idempotencyKeyRef = useRef<string | null>(null);

  const toggleMore = () => {
    if (moreAnchor) {
      setMoreAnchor(null);
      return;
    }
    moreAnchorRef.current?.measureInWindow((x, y, width, height) => {
      setMoreAnchor({ height, width, x, y });
    });
  };

  const moreBelow =
    (moreAnchor?.y ?? 0) + (moreAnchor?.height ?? 0) + MORE_SIDE_OFFSET;
  const moreRoomBelow =
    window.height -
    insets.bottom -
    MORE_EDGE_MARGIN -
    (moreBelow + MORE_MENU_HEIGHT);
  const moreMenuTop =
    moreRoomBelow >= 0
      ? moreBelow
      : Math.max(
          insets.top + MORE_EDGE_MARGIN,
          (moreAnchor?.y ?? 0) - MORE_SIDE_OFFSET - MORE_MENU_HEIGHT
        );
  const moreMenuLeft = Math.max(
    MORE_EDGE_MARGIN,
    Math.min(
      moreAnchor?.x ?? 0,
      window.width - MORE_MENU_WIDTH - MORE_EDGE_MARGIN
    )
  );

  const isGust = mode === "gust";
  const isResponse = replyTo !== null;
  const input = premiumInput(isDark, focused);
  const { hasError, isBusy, mediaIds } = scopeReadiness(attachments);
  const hasAudioOrGif = attachments.some(
    (item) => item.family === "AUDIO" || item.isGif
  );
  const capacityFull = attachments.length >= MAX_POST_ATTACHMENTS;
  const hasVideo = attachments.some((item) => item.family === "VIDEO");
  // Per-button lock reasons (web's disabledTypes + title tooltips): locked
  // controls stay tappable so the tap explains itself with the same copy.
  const mediaLockState = {
    attachmentCount: attachments.length,
    capacityFull,
    hasAudio: attachments.some((item) => item.family === "AUDIO"),
    hasGif: attachments.some((item) => item.isGif),
    hasVideo,
    isGust,
  };
  const photosLock = mediaLockReason("photos", mediaLockState);
  const gifLock = mediaLockReason("gif", mediaLockState);
  const audioLock = mediaLockReason("audio", mediaLockState);
  const modeLocked =
    gustOptions.busy ||
    isResponse ||
    Boolean(
      draft.hnStory ||
      draft.worldStory ||
      draft.lemmyShare ||
      draft.communitySharePostId
    ) ||
    attachments.length > 1 ||
    hasAudioOrGif ||
    (attachments.length === 1 && !hasVideo);
  const trimmed = draft.text.trim();
  const [selectedDid, setSelectedDid] = useState<string | null>(null);

  const canCrosspost = Boolean(
    viewerId &&
    trimmed &&
    !isResponse &&
    !isGust &&
    !draft.hnStory &&
    !draft.worldStory &&
    !draft.lemmyShare &&
    !draft.communityId &&
    !draft.communitySharePostId
  );
  const connection = useProtocolResource(
    `bluesky-connection:${viewerId ?? "guest"}`,
    async (signal) =>
      blueskyConnectionSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", { signal })
      ),
    canCrosspost
  );
  const destination =
    canCrosspost && connection.data?.canReply ? connection.data.did : null;
  const thread = useMemo(
    () => (destination ? blueskyThread(trimmed) : []),
    [destination, trimmed]
  );
  if (selectedDid && (selectedDid !== destination || !thread.length)) {
    setSelectedDid(null);
  }
  const blueskyDid =
    destination && selectedDid === destination && thread.length
      ? destination
      : undefined;
  const words = wordCount(draft.text);
  const gustNearLimit =
    isGust &&
    (words >= GUST_CAPTION_MAX_WORDS * 0.8 ||
      draft.text.length >= GUST_CAPTION_MAX_CHARS * 0.8);
  const gustExceeded =
    isGust &&
    (words > GUST_CAPTION_MAX_WORDS ||
      draft.text.length > GUST_CAPTION_MAX_CHARS);
  const canPublish =
    (isGust ? hasVideo : hasFleetContent(draft, mediaIds.length)) &&
    !isBusy &&
    !hasError &&
    !gustExceeded &&
    !gustOptions.busy &&
    (!isGust ||
      (!gustOptions.error &&
        gustOptions.sound?.status !== "error" &&
        gustOptions.thumbnail?.status !== "error"));

  const trigger: ActiveTrigger | null = focused
    ? activeTrigger(draft.text, selection.start)
    : null;

  const addPicked = (picked: PickedMedia[]) => {
    if (picked.length === 0) {
      return;
    }
    const result = attachmentActions.add(POST_SCOPE, picked, {
      gust: isGust,
      max: MAX_POST_ATTACHMENTS,
      purpose: "post",
      waitForProcessing: false,
    });
    if (result.rejected === "limit") {
      toast({
        description: `Posts hold up to ${MAX_POST_ATTACHMENTS} attachments.`,
        title: "Attachment Limit",
        variant: "destructive",
      });
      return;
    }
    if (result.rejected === "unsupported") {
      toast({
        description: "That file type isn't supported.",
        title: "Not allowed with this media",
        variant: "destructive",
      });
      return;
    }
    if (result.rejected) {
      toast({
        description: "Audio and GIFs go solo, and gusts take one video.",
        title: "Not allowed with this media",
        variant: "destructive",
      });
    }
  };

  const openPhotos = async (source: "camera" | "image" | "video") => {
    setTray(null);
    try {
      const remaining = isGust ? 1 : MAX_POST_ATTACHMENTS - attachments.length;
      addPicked(
        await pickPhotosAndVideos({
          chooseQuality: true,
          remaining,
          camera: source === "camera",
          imagesOnly: source === "image",
          videoOnly: isGust || source === "video",
        })
      );
    } catch {
      toast({
        description: "Check your device permissions and try again.",
        title:
          source === "camera" ? "Camera unavailable" : "Photos unavailable",
        variant: "destructive",
      });
    }
  };

  const openAudio = async () => {
    setTray(null);
    setMoreAnchor(null);
    try {
      addPicked(await pickAudioFile());
    } catch {
      toast({
        description: "Couldn't open your files, try again?",
        title: "Files Unavailable",
        variant: "destructive",
      });
    }
  };

  const pickGif = async (gif: KlipyGif) => {
    setTray(null);
    try {
      addPicked([await downloadGif(gif)]);
    } catch {
      toast({
        description: "Couldn't add that GIF, try another?",
        title: "GIF Failed",
        variant: "destructive",
      });
    }
  };

  const saveAlt = async (localId: string, alt: string) => {
    setAltTarget(null);
    const saved = await attachmentActions.setAltText(localId, alt);
    if (!saved) {
      toast({
        description: "Couldn't save that alt text, try again?",
        title: "Alt Text Failed",
        variant: "destructive",
      });
    }
  };

  const successCopy = (): string => {
    if (isResponse) {
      return "Your response is live.";
    }
    if (isGust) {
      return "Your gust is live.";
    }
    return "Your fleet is live, nice one!";
  };

  const submit = async () => {
    if (!canPublish) {
      return;
    }
    if (idempotencyKeyRef.current === null) {
      idempotencyKeyRef.current = newIdempotencyKey();
    }
    // No-op unless the composer is editing: a double-tap that lands before
    // the first `publishing` render commits still sees `publishing` here.
    if (!beginPublish(idempotencyKeyRef.current)) {
      return;
    }
    const inlineRelations = collectRelations(draft.text, {
      mentions: draft.mentions,
      tags: draft.tags,
    });
    const relations = isGust
      ? gustRelations(inlineRelations, {
          mentions: draft.gustMentions,
          tags: draft.gustTags,
        })
      : inlineRelations;
    try {
      if (isGust && gustVideo) {
        await flushGustAlt(gustVideo.localId);
      }
      const result = await publishPost(
        {
          // A pure community reshare has no caption of its own: the server
          // allows that only because communitySharePostId is present.
          ...composerPublishContext(
            draft,
            replyTo?.externalParentUri ? undefined : replyTo?.id
          ),
          ...(replyTo?.externalParentUri
            ? { externalParentUri: replyTo.externalParentUri }
            : {}),
          blueskyDid,
          content: lemmyShareContent(trimmed, draft.lemmyShare),
          dismissedEmbedUrls,
          isGust: isResponse ? false : isGust,
          mediaIds,
          mentions: relations.mentions,
          tags: relations.tags,
        },
        idempotencyKeyRef.current
      );
      if (replyTo?.externalParentUri && viewerId) {
        recordExternalResponse(replyTo.externalParentUri, viewerId);
      }
      idempotencyKeyRef.current = null;
      for (const item of attachments) {
        clearGustOptions(item.localId);
      }
      attachmentActions.clear(POST_SCOPE, { discard: false });
      setSelectedDid(null);

      clearDraft();
      // A published share is consumed everywhere: web's hnShareStore.clearState
      // runs on the same success path so a later composer opens clean.
      clearStoredHnShare();
      setAltTarget(null);
      setTray(null);
      setDismissedEmbedUrls([]);
      // Reveal fleets in Home; Gusts open their own feed after closing the composer.
      if (result.kind === "created" && !isResponse && !isGust) {
        revealPublishedPost(result.post, viewerId);
      }
      toast({
        description: blueskyDid
          ? blueskyDeliveryMessage(
              result.kind === "created"
                ? result.post.blueskyDelivery
                : undefined
            )
          : successCopy(),
        title: isResponse ? "Response Posted" : "Posted",
      });
      onPublished?.();
      if (!isResponse && isGust) {
        router.push({
          params: {
            id: result.kind === "created" ? result.post.id : result.postId,
          },
          pathname: "/gusts",
        });
      }
    } catch (error) {
      failPublish(
        error instanceof Error && error.message
          ? error.message
          : "Couldn't create your post, try again?"
      );
      toast({
        description:
          error instanceof Error && error.message
            ? error.message
            : "Couldn't create your post, try again?",
        title: "Post Failed",
        variant: "destructive",
      });
    }
    resolvePublish();
  };

  const insertToken = (token: string, onPick: () => void) => {
    if (!trigger) {
      return;
    }
    const next = applySuggestion(draft.text, selection.start, trigger, token);
    setDraft({ text: next.text });
    setSelection({ end: next.cursor, start: next.cursor });
    setForcedSelection({ end: next.cursor, start: next.cursor });
    onPick();
  };

  const altAttachment = attachments.find((item) => item.localId === altTarget);
  const panel = isDark ? APPLE_PANEL_TOKENS.dark : APPLE_PANEL_TOKENS.light;

  const allImages =
    attachments.length >= 3 &&
    attachments.every((item) => item.family === "IMAGE" && !item.isGif);

  let capacityChip: { background: string; color: string } = {
    background: isDark ? "#303030" : "#e8e8e8",
    color: text.muted,
  };
  if (capacityFull) {
    capacityChip = {
      background: "rgba(220, 38, 38, 0.1)",
      color: text.destructive,
    };
  } else if (attachments.length >= MAX_POST_ATTACHMENTS - 3) {
    capacityChip = {
      background: "rgba(245, 158, 11, 0.1)",
      color: isDark ? "#fbbf24" : "#d97706",
    };
  }

  let capacityHint: React.ReactNode = null;
  if (capacityFull) {
    capacityHint = (
      <Text style={[styles.capacityHint, { color: text.destructive }]}>
        limit reached
      </Text>
    );
  } else if (attachments.length > 1) {
    capacityHint = (
      <Text style={[styles.capacityHint, { color: text.muted }]}>
        tap the grip to move a tile up
      </Text>
    );
  }

  const inline = variant === "feed";
  const captionBlock = (
    <>
      <View
        style={[
          styles.inputBox,
          { backgroundColor: input.background, boxShadow: input.shadows },
        ]}
      >
        <PostCaptionInput
          avatarBase={getApiBaseUrl()}
          mentions={draft.mentions}
          label={isGust ? "Gust caption" : "Post text"}
          autoFocus={!inline}
          color={input.text}
          isDark={isDark}
          onChange={(value, range) => {
            setDraft({ text: value });
            setSelection(range);
            setForcedSelection(null);
            return Promise.resolve();
          }}
          onFocusChange={(value) => {
            setFocused(value);
            onFocusChange?.(value);
            return Promise.resolve();
          }}
          onHeightChange={(height) => {
            setInputHeight(height);
            return Promise.resolve();
          }}
          onSelectionChange={(range) => {
            setSelection(range);
            setForcedSelection(null);
            return Promise.resolve();
          }}
          placeholder={
            isGust
              ? "Add a caption for your gust..."
              : "What's crack-a-lackin'?"
          }
          placeholderColor={input.placeholder}
          selection={forcedSelection}
          value={draft.text}
          dom={{
            containerStyle: {
              backgroundColor: "transparent",
              flex: 0,
              height: Math.min(inputHeight, 296),
            },
            keyboardDisplayRequiresUserAction: false,
            scrollEnabled: true,
            style: {
              backgroundColor: "transparent",
              flex: 0,
              height: Math.min(inputHeight, 296),
              width: "100%",
            },
            useExpoDOMWebView: true,
          }}
        />
        <ComposerTray>
          {tray === "gif" && !isGust && !gifLock && (
            <View
              style={[styles.gifPanel, { borderTopColor: theme.dividerLine }]}
            >
              <GifPicker
                disabled={isBusy}
                onSelect={pickGif}
                onClose={() => setTray(null)}
              />
            </View>
          )}
        </ComposerTray>
      </View>
      <InlineSuggestions
        active={trigger}
        excludedTags={draft.tags}
        excludedUserIds={draft.mentions.map((mention) => mention.id)}
        onPickTag={(tag) =>
          insertToken(tag, () =>
            setDraft({
              tags: draft.tags.includes(tag)
                ? draft.tags
                : [...draft.tags, tag],
            })
          )
        }
        onPickUser={(user) =>
          insertToken(user.username, () =>
            setDraft({
              mentions: draft.mentions.some((m) => m.id === user.id)
                ? draft.mentions
                : [...draft.mentions, user],
            })
          )
        }
      />
    </>
  );
  const publishControls = (
    <>
      <ModeToggle
        disabled={modeLocked}
        isGust={isGust}
        onChange={(gust) => {
          setMoreAnchor(null);
          setTray(null);
          setMode(gust ? "gust" : "post");
        }}
      />
      <PublishButton
        disabled={!canPublish}
        label={isGust ? "Gust" : "Fleet"}
        loading={publishing}
        onPress={() => {
          void submit();
        }}
      />
    </>
  );
  if (isGust && gustVideo) {
    return (
      <GustEditor
        attachment={gustVideo}
        caption={captionBlock}
        footer={publishControls}
        viewerAvatar={viewerAvatar}
        counter={
          gustNearLimit ? (
            <View style={styles.counterRow}>
              <AnimatedWordCounter
                current={words}
                max={GUST_CAPTION_MAX_WORDS}
              />
              <Text style={[styles.counter, { color: text.muted }]}>
                {draft.text.length}/{GUST_CAPTION_MAX_CHARS} chars
              </Text>
            </View>
          ) : null
        }
      />
    );
  }

  return (
    <View
      style={[
        styles.root,
        // The inline row sits directly on the feed, so it wears the feed's own
        // page background (web's --background-alt) rather than a hardcoded
        // shade, and is separated by the app's standard hairline divider. Using
        // the tokens keeps it in step with the feed across both themes. It
        // scrolls with the feed beneath it through the shared editor layer.
        inline
          ? {
              backgroundColor: theme.containerBg,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderColor: theme.dividerLine,
            }
          : null,
      ]}
    >
      {cropper}
      {replyTo ? (
        <ResponsePreview onClear={clearReplyTo} replyTo={replyTo} />
      ) : null}
      {!replyTo &&
      (draft.communityShare || draft.communityId || draft.lemmyShare) ? (
        <CommunityContextPreview
          draft={draft}
          onClear={() =>
            setDraft({
              communityId: undefined,
              communityShare: undefined,
              lemmyShare: undefined,
              communitySharePostId: undefined,
              communitySlug: undefined,
            })
          }
        />
      ) : null}
      <View style={styles.row}>
        <UserAvatar radius={16} size={48} url={viewerAvatar} />
        <View style={styles.column}>
          {captionBlock}
          {draft.hnStory || draft.worldStory || draft.lemmyShare ? null : (
            <ComposerLinkPreviews
              content={draft.text}
              dismissedUrls={dismissedEmbedUrls}
              onDismiss={(url) =>
                setDismissedEmbedUrls((current) =>
                  current.includes(url) ? current : [...current, url]
                )
              }
            />
          )}
          {!isGust && draft.worldStory ? (
            <View style={{ marginTop: 12 }}>
              <WorldShareCard
                onRemove={() => setDraft(removeWorldStory(draft))}
                story={draft.worldStory}
              />
            </View>
          ) : null}
          {!isGust && draft.hnStory ? (
            <View style={{ marginTop: 12 }}>
              <HNStoryCard
                post={{
                  hnStoryShare: {
                    ...draft.hnStory,
                    by: draft.hnStory.by ?? undefined,
                    descendants: draft.hnStory.descendants ?? undefined,
                    score: draft.hnStory.score ?? undefined,
                    time: draft.hnStory.time ?? undefined,
                    url: draft.hnStory.url ?? undefined,
                  },
                }}
                onRemove={() => {
                  // Removing the story drops the pending share too, so a later
                  // composer open cannot resurrect it (web's clearState).
                  clearStoredHnShare();
                  setDraft(removeHnStory(draft));
                }}
              />
            </View>
          ) : null}

          {gustNearLimit ? (
            <View style={styles.counterRow}>
              <AnimatedWordCounter
                current={words}
                max={GUST_CAPTION_MAX_WORDS}
              />
              <Text style={[styles.counter, { color: text.muted }]}>
                {draft.text.length}/{GUST_CAPTION_MAX_CHARS} chars
              </Text>
            </View>
          ) : null}

          {!isGust && attachments.length > 0 ? (
            <Animated.View
              entering={reveal}
              exiting={dismiss}
              style={styles.capacityRow}
            >
              <Text
                style={[
                  styles.capacity,
                  {
                    backgroundColor: capacityChip.background,
                    color: capacityChip.color,
                  },
                ]}
              >
                {attachments.length}/{MAX_POST_ATTACHMENTS}
              </Text>
              {capacityHint}
            </Animated.View>
          ) : null}

          {attachments.length > 0 ? (
            <View
              collapsable={false}
              style={[styles.tiles, allImages && styles.tilesGrid]}
            >
              {attachments.map((item, index) => (
                <Animated.View
                  entering={reveal}
                  exiting={dismiss}
                  layout={reflow}
                  key={item.localId}
                  style={allImages ? styles.gridCell : styles.listCell}
                >
                  <AttachmentTile
                    attachment={item}
                    onEditMedia={
                      item.family === "IMAGE"
                        ? () => {
                            void editAttachment(item);
                          }
                        : undefined
                    }
                    onEditAlt={
                      isGust ? undefined : () => setAltTarget(item.localId)
                    }
                    onRemove={() => {
                      if (altTarget === item.localId) {
                        setAltTarget(null);
                      }
                      attachmentActions.remove(item.localId);
                      clearGustOptions(item.localId);
                    }}
                    onRetry={() => attachmentActions.retry(item.localId)}
                  />
                  {attachments.length > 1 && index > 0 ? (
                    <View style={styles.grip}>
                      <IconButton3D
                        accessibilityLabel="Move attachment earlier"
                        icon={GripVertical}
                        iconSize={14}
                        onPress={() =>
                          attachmentActions.move(POST_SCOPE, index, index - 1)
                        }
                        size={28}
                      />
                    </View>
                  ) : null}
                </Animated.View>
              ))}
            </View>
          ) : null}

          <ComposerTray>
            {altAttachment && !isGust ? (
              <AltTextPanel
                attachment={altAttachment}
                key={altAttachment.localId}
                onClose={() => setAltTarget(null)}
                onSave={(alt) => {
                  void saveAlt(altAttachment.localId, alt);
                }}
              />
            ) : null}
          </ComposerTray>
          {destination ? (
            <BlueskyCrosspost
              key={destination}
              thread={thread}
              enabled={Boolean(blueskyDid)}
              disabled={publishing}
              attachments={attachments.length > 0}
              onChange={(checked) =>
                setSelectedDid(checked ? destination : null)
              }
            />
          ) : null}
          <ComposerTray>
            {tray === "media" && !photosLock && !(isGust && hasVideo) ? (
              <PostMediaChoices
                videoOnly={isGust}
                onSelect={(source) => {
                  void openPhotos(source);
                }}
                onClose={() => setTray(null)}
              />
            ) : null}
          </ComposerTray>
          <Animated.View layout={reflow} style={styles.toolbar}>
            <View style={styles.toolbarLeft}>
              <ToolbarButton
                disabled={isGust && hasVideo}
                lockReason={photosLock}
                icon={isGust ? Video : ImageIcon}
                label={isGust ? "Upload video" : "Photos & Videos"}
                active={tray === "media"}
                onPress={() =>
                  setTray((current) => (current === "media" ? null : "media"))
                }
              />
              {isGust ? null : (
                <>
                  <View collapsable={false} ref={moreAnchorRef}>
                    <ToolbarButton
                      active={moreAnchor !== null}
                      disabled={capacityFull}
                      icon={MoreHorizontal}
                      label="More attachment options"
                      onPress={toggleMore}
                    />
                  </View>
                  {moreAnchor ? (
                    <MotionModal
                      animationType="fade"
                      navigationBarTranslucent
                      onRequestClose={() => setMoreAnchor(null)}
                      statusBarTranslucent
                      transparent
                      visible
                    >
                      <Pressable
                        accessibilityLabel="Close attachment options"
                        onPress={() => setMoreAnchor(null)}
                        style={StyleSheet.absoluteFill}
                      />
                      <Animated.View
                        entering={reveal}
                        onStartShouldSetResponder={() => true}
                        style={[
                          styles.moreMenu,
                          {
                            backgroundColor: panel.background,
                            borderColor: panel.border,
                            boxShadow: panel.shadows,
                            left: moreMenuLeft,
                            top: moreMenuTop,
                          },
                        ]}
                      >
                        <Pressable
                          accessibilityHint={gifLock ?? undefined}
                          accessibilityRole="button"
                          accessibilityState={{ disabled: gifLock !== null }}
                          onPress={() => {
                            if (gifLock) {
                              setMoreAnchor(null);
                              toast({
                                description: gifLock,
                                title: "Not allowed with this media",
                              });
                              return;
                            }
                            setMoreAnchor(null);
                            setTray((open) => (open === "gif" ? null : "gif"));
                          }}
                          style={({ pressed }) => [
                            styles.moreItem,
                            pressed && {
                              backgroundColor: isDark ? "#303030" : "#e8e8e8",
                            },
                            gifLock !== null && styles.disabled,
                          ]}
                        >
                          <Clapperboard color={text.muted} size={18} />
                          <Text
                            style={[
                              styles.moreText,
                              { color: text.foreground },
                            ]}
                          >
                            GIFs
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityHint={audioLock ?? undefined}
                          accessibilityRole="button"
                          accessibilityState={{ disabled: audioLock !== null }}
                          onPress={() => {
                            if (audioLock) {
                              setMoreAnchor(null);
                              toast({
                                description: audioLock,
                                title: "Not allowed with this media",
                              });
                              return;
                            }
                            setMoreAnchor(null);
                            void openAudio();
                          }}
                          style={({ pressed }) => [
                            styles.moreItem,
                            pressed && {
                              backgroundColor: isDark ? "#303030" : "#e8e8e8",
                            },
                            audioLock !== null && styles.disabled,
                          ]}
                        >
                          <FileAudio color={text.muted} size={18} />
                          <Text
                            style={[
                              styles.moreText,
                              { color: text.foreground },
                            ]}
                          >
                            Audio Files
                          </Text>
                        </Pressable>
                      </Animated.View>
                    </MotionModal>
                  ) : null}
                </>
              )}
            </View>
            <View style={styles.toolbarRight}>{publishControls}</View>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  capacity: {
    borderRadius: 9999,
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  capacityHint: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  capacityRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
  },
  column: {
    flex: 1,
    minWidth: 0,
  },
  counter: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    marginTop: 8,
  },
  counterRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  dimmed: {
    opacity: 0.5,
  },
  disabled: {
    opacity: 0.5,
  },
  gifPanel: {
    height: 276,
    borderTopWidth: 1,
    marginTop: 8,
    paddingTop: 8,
  },
  gridCell: {
    width: "31.5%",
  },
  grip: {
    left: 8,
    position: "absolute",
    top: 8,
  },
  inputBox: {
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  listCell: {
    width: "100%",
  },
  moreItem: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  moreMenu: {
    borderRadius: 12,
    borderWidth: 1,
    // Rendered inside an anchored Modal overlay to float above all FlatList
    // rows and avoid being painted over or clipped on Android.
    elevation: 8,
    minWidth: MORE_MENU_WIDTH,
    padding: 6,
    position: "absolute",
  },
  moreText: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  publish: {
    flexDirection: "row",
    gap: 6,
    minHeight: 32,
    minWidth: 72,
    paddingHorizontal: 16,
  },
  publishText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
    letterSpacing: -0.3,
    ...({ textShadow: "0 1px 1px rgba(0, 0, 0, 0.2)" } as Record<
      string,
      string
    >),
  },
  root: {
    gap: 20,
    padding: 20,
  },
  row: {
    flexDirection: "row",
    gap: 20,
  },
  segment: {
    alignItems: "center",
    borderRadius: 9999,
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  segmentText: {
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  tiles: {
    gap: 12,
    marginTop: 12,
  },
  tilesGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  toggle: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: 1,
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
    flexDirection: "row",
    gap: 2,
    minHeight: 36,
    padding: 2,
  },
  toolButton: {
    alignItems: "center",
    borderRadius: 9999,
    height: 32,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  toolbar: {
    flexWrap: "wrap",
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    marginTop: 12,
    zIndex: 20,
  },
  toolbarLeft: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  toolbarRight: {
    flexWrap: "wrap",
    justifyContent: "flex-end",
    marginLeft: "auto",
    maxWidth: "100%",
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
});
