// Post overflow menu: 1:1 native port of web's PostMoreButton dropdown
// (posts/actions/post-more-button.tsx on the shadcn DropdownMenu). A
// panel-3d popover anchored under the `...` trigger, aligned to its right
// edge with a 4px offset, flipping above when there is no room below. It
// opens with the Radix/tw-animate entrance (fade, zoom from 95%, 8px slide
// from the trigger side) and closes with the fade + zoom out. Items use the
// `pill-3d-hover` treatment while pressed.
//
// Entries follow web's rules: Not interested (signed in, not the author),
// Show/Hide alt (only when an attachment is described), Show/Hide captions
// (posts with video, not moderated), then Share to feed, Moderation, Edit
// tags and Delete for a viewer who may moderate the post.
//
// Those last four used to be omitted here because web drove them through
// Next server actions with no REST equivalent. The web app now exposes
// DELETE /api/posts/:id, PATCH /api/posts/:id and POST .../tags, so the
// native menu offers the same entries web does rather than leaving a menu
// that could only hide a post. Share to feed is not one of those routes: it
// opens the composer pre-filled, and the publish carries
// communitySharePostId.
import { canFollowPostAuthor } from "@asm/protocols/discovery";
import {
  Captions,
  Flag,
  Ban,
  EyeOff,
  Pencil,
  Repeat2,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react-native";
import type { ComponentType } from "react";
import { useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { blueskyConnectionSchema } from "@/features/network/lib/bluesky-connection";
import { networkRequest } from "@/features/network/lib/network-api";
import { useProtocolResource } from "@/features/network/state/use-protocol-resource";
import {
  APPLE_PANEL_SHADOWS,
  APPLE_PANEL_SHADOWS_DARK,
  useAppTheme,
} from "@/theme";

import type { FeedPost } from "../lib/feed-types";
import { buildMoreEntries as buildEntryList } from "../lib/more-entries";
import type {
  MoreAction,
  MoreMenuEntry as MoreMenuEntryData,
} from "../lib/more-entries";
import { PostAuthorFollow } from "./post-author-follow";

export type { MoreAction } from "../lib/more-entries";

// The entry list is pure data with no React or react-native in it, so it
// lives in lib/ where a test can reach it. This panel is what turns an entry
// into something drawable, which is why the glyph lives here.

// Trigger rect in window coordinates (measureInWindow).
export interface MenuAnchor {
  height: number;
  width: number;
  x: number;
  y: number;
}

// A lib entry with the glyph the panel draws it with.
export interface MoreMenuEntry<Action = MoreAction> extends Omit<
  MoreMenuEntryData,
  "action"
> {
  action: Action;
  followPost?: FeedPost;
  icon: ComponentType<{ color?: string; size?: number }>;
}

// The glyph for each action. Kept here rather than in the entry list so that
// list stays free of react-native and therefore testable. Exported because
// callers that hand-build a single entry still need the right glyph.
export const ACTION_ICONS: Record<
  MoreAction["type"],
  ComponentType<{ color?: string; size?: number }>
> = {
  delete: Trash2,
  "edit-tags": Pencil,
  follow: UserPlus,
  report: Flag,
  account: Flag,
  block: Ban,
  hide: EyeOff,
  moderate: ShieldCheck,
  "share-to-feed": Repeat2,
  "toggle-alt": Captions,
  "toggle-captions": Captions,
  "toggle-transcript": Captions,
};

// The lib's entry list with a glyph attached to each one.
export function buildMoreEntries(options: {
  post: FeedPost;
  showCaptions: boolean;
  showingAlt: boolean;
  viewerId?: string | null;
  viewerRole?: string | null;
}): MoreMenuEntry[] {
  const entries: MoreMenuEntry[] = buildEntryList(options).map((entry) => ({
    ...entry,
    icon: ACTION_ICONS[entry.action.type],
  }));
  if (
    options.viewerId &&
    options.post.user &&
    options.post.user.id !== options.viewerId
  ) {
    entries.unshift({
      action: { type: "follow" },
      followPost: options.post,
      icon: UserPlus,
      label: "Follow",
    });
  }
  return entries;
}

// `.panel-3d` on hsl(var(--background-alt)).
const PANEL_LIGHT = {
  background: "#f3f4f6",
  border: "rgba(0, 0, 0, 0.12)",
  shadows: APPLE_PANEL_SHADOWS,
} as const;
const PANEL_DARK = {
  background: "#171717",
  border: "rgba(255, 255, 255, 0.12)",
  shadows: APPLE_PANEL_SHADOWS_DARK,
} as const;

// `.pill-3d-hover:hover`, light + dark.
const ITEM_PRESSED_LIGHT = {
  color: "#1c1f26",
  gradient: ["#e4e7ec", "#c6ccd5"],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1.5px 2px rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(0, 0, 0, 0.08), 0 1px 1px rgba(0, 0, 0, 0.05), 0 2px 4px rgba(0, 0, 0, 0.06)",
} as const;
const ITEM_PRESSED_DARK = {
  color: "#ffffff",
  gradient: ["#8f96a3", "#5c6370"],
  shadows:
    "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(45, 50, 60, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)",
} as const;

// --popover-foreground, light + dark.
const ITEM_TEXT_LIGHT = "#202020";
const ITEM_TEXT_DARK = "#eeeeee";

// Geometry: sideOffset 4, content p-1.5 inside a 1px border, items py-2
// around a 20px text-sm line. Height is computed up front so the side flip
// needs no measuring pass.
const SIDE_OFFSET = 4;
const PANEL_PADDING = 6;
const PANEL_BORDER = 1;
const ITEM_HEIGHT = 36;
const EDGE_MARGIN = 8;
// tw-animate-css defaults: 150ms, `ease`.
const ANIM_MS = 150;
const CSS_EASE = Easing.bezier(0.25, 0.1, 0.25, 1);

function MenuItem<Action>({
  entry,
  isDark,
  onSelect,
}: {
  entry: MoreMenuEntry<Action>;
  isDark: boolean;
  onSelect: () => void;
}) {
  if (entry.followPost) {
    return (
      <PostAuthorFollow post={entry.followPost} menu onSelected={onSelect} />
    );
  }
  const pressedTone = isDark ? ITEM_PRESSED_DARK : ITEM_PRESSED_LIGHT;
  let restingText: string = isDark ? ITEM_TEXT_DARK : ITEM_TEXT_LIGHT;
  if (entry.destructive) {
    restingText = isDark ? "#ff6b6b" : "#dc2626";
  }
  const Icon = entry.icon;
  return (
    <Pressable
      accessibilityLabel={entry.label}
      accessibilityRole="menuitem"
      onPress={onSelect}
    >
      {({ pressed }) => (
        <View style={styles.item}>
          {/* Mounted fresh on press (a shadow added to an existing view
              draws square on Android), with the recipe's inset lip kept
              above the gradient. */}
          {pressed ? (
            <Gradient3D
              colors={pressedTone.gradient}
              radius={6}
              shadows={pressedTone.shadows}
              style={styles.itemFill}
            />
          ) : null}
          <Icon color={pressed ? pressedTone.color : restingText} size={16} />
          <Text
            style={[
              styles.itemLabel,
              { color: pressed ? pressedTone.color : restingText },
            ]}
          >
            {entry.label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function MoreMenu<Action extends { type: string } = MoreAction>({
  align = "end",
  anchor,
  entries: providedEntries,
  onAction,
  onClose,
  minWidth = 128,
}: {
  align?: "end" | "start";
  anchor: MenuAnchor | null;
  entries: MoreMenuEntry<Action>[];
  onAction: (action: Action) => void;
  onClose: () => void;
  minWidth?: number;
}) {
  const { user } = useSessionContext();
  const connection = useProtocolResource(
    `bluesky-connection:${user?.id ?? "guest"}`,
    async (signal) =>
      blueskyConnectionSchema.parse(
        await networkRequest("/api/protocols/bluesky/likes", { signal })
      ),
    Boolean(
      anchor &&
      user &&
      providedEntries.some((entry) => entry.followPost?.external)
    )
  );
  const entries = providedEntries.filter((entry) => {
    const post = entry.followPost;
    if (!post) {
      return true;
    }
    return canFollowPostAuthor({
      authorId: post.user?.id,
      connectionKnown: Boolean(connection.data),
      externalDid: post.external?.author.id,
      viewerDid: connection.data?.did,
      viewerId: user?.id,
    });
  });
  const { isDark } = useAppTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // oxlint-disable-next-line react/hook-use-state -- single stable Animated.Value created once; no setter is ever needed
  const [progress] = useState(() => new Animated.Value(0));
  const [closing, setClosing] = useState(false);
  const open = anchor !== null && entries.length > 0;

  useEffect(() => {
    if (!open) {
      return;
    }
    progress.setValue(0);
    const enter = Animated.timing(progress, {
      duration: ANIM_MS,
      easing: CSS_EASE,
      toValue: 1,
      useNativeDriver: true,
    });
    enter.start();
    return () => {
      enter.stop();
    };
  }, [open, progress]);

  const dismiss = (after?: () => void) => {
    if (closing) {
      return;
    }
    setClosing(true);
    Animated.timing(progress, {
      duration: ANIM_MS,
      easing: CSS_EASE,
      toValue: 0,
      useNativeDriver: true,
    }).start(() => {
      setClosing(false);
      onClose();
      after?.();
    });
  };

  if (!open) {
    return null;
  }

  const panel = isDark ? PANEL_DARK : PANEL_LIGHT;
  const panelHeight =
    entries.length * ITEM_HEIGHT + PANEL_PADDING * 2 + PANEL_BORDER * 2;
  const below = anchor.y + anchor.height + SIDE_OFFSET;
  const roomBelow = window.height - insets.bottom - EDGE_MARGIN - below;
  const side = roomBelow >= panelHeight ? "bottom" : "top";
  const top =
    side === "bottom"
      ? below
      : Math.max(
          insets.top + EDGE_MARGIN,
          anchor.y - SIDE_OFFSET - panelHeight
        );
  const horizontalPosition =
    align === "start"
      ? {
          left: Math.max(
            EDGE_MARGIN,
            Math.min(anchor.x, window.width - EDGE_MARGIN - minWidth)
          ),
        }
      : {
          right: Math.max(
            EDGE_MARGIN,
            window.width - (anchor.x + anchor.width)
          ),
        };
  // slide-in-from-top-2 (bottom side) / slide-in-from-bottom-2 (top side);
  // the exit only fades and zooms, so the slide is tied to the entrance.
  const slideFrom = side === "bottom" ? -8 : 8;

  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={() => dismiss()}
      statusBarTranslucent
      transparent
      visible
    >
      <Pressable
        accessibilityLabel="Close menu"
        onPress={() => dismiss()}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        accessibilityRole="menu"
        style={[
          styles.panel,
          {
            backgroundColor: panel.background,
            borderColor: panel.border,
            boxShadow: panel.shadows,
            minWidth,
            opacity: progress,
            ...horizontalPosition,
            top,
            transform: [
              {
                translateY: closing
                  ? 0
                  : progress.interpolate({
                      inputRange: [0, 1],
                      outputRange: [slideFrom, 0],
                    }),
              },
              {
                scale: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.95, 1],
                }),
              },
            ],
            transformOrigin: `${side === "bottom" ? "top" : "bottom"} ${align === "start" ? "left" : "right"}`,
          },
        ]}
      >
        {entries.map((entry) => (
          <MenuItem
            entry={entry}
            isDark={isDark}
            key={entry.action.type}
            onSelect={() => {
              // Web runs the item's handler on click while the menu animates
              // out; here the action lands once the exit finishes so the
              // list update never re-renders under a half-closed panel.
              dismiss(() => {
                if (!entry.followPost) {
                  onAction(entry.action);
                }
              });
            }}
          />
        ))}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  item: {
    alignItems: "center",
    borderRadius: 6,
    flexDirection: "row",
    gap: 12,
    height: ITEM_HEIGHT,
    paddingHorizontal: 8,
  },
  itemFill: {
    borderRadius: 6,
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  itemLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 20,
  },
  panel: {
    borderRadius: 12,
    borderWidth: PANEL_BORDER,
    minWidth: 128,
    padding: PANEL_PADDING,
    position: "absolute",
  },
});
