import type { TextSegment } from "@asm/protocols/contracts";
// Bio renderer for the profile popup: web's PostInlineContent in chip mode
// (post-inline-content.tsx with linkBadge="chip"). URLs become link pills
// (platform glyph or host-initial tile + host label), @mentions become
// mention pills with an avatar, #tags become tag pills.
//
// React Native cannot nest Views inside flowing Text, so segments lay out in
// a wrapping row (the standard native linkify arrangement) instead of true
// inline flow. Mention and tag pills navigate, as they do in web's
// post-meta.tsx.
import { useRecyclingState } from "@shopify/flash-list";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { Hash } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import avatarPlaceholder from "@/assets/images/avatar-placeholder.png";
import { metaChip } from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { SiteIcon } from "@/features/feed/components/site-icon";
import { externalInlineSegments } from "@/features/network/lib/source-text";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { inlineContentRows, POST_PILL_GAP } from "../lib/inline-content";
import { popupCache } from "./profile-cache";
import { fetchLinkPreview } from "./profile-data";
import type { BioSegment } from "./profile-utils";
import {
  clampBioSegments,
  clampBioSegmentsByLines,
  estimateCharsPerLine,
  hostLabel,
  safeLinkUrl,
  segmentBioContent,
} from "./profile-utils";

// At most this many pills per bio resolve a preview title (web caps inline
// previews the same way); the rest keep their host label.
const MAX_PREVIEW_PILLS = 5;
// Keep the rim and lip to one physical pixel each on high-density Android screens.
const CHIP_EDGE = Platform.OS === "android" ? StyleSheet.hairlineWidth : 1;

function ChipShell({
  accessibilityLabel,
  children,
  onPress,
  tint,
}: {
  accessibilityLabel: string;
  children: ReactNode;
  onPress: () => void;
  tint?: string;
}) {
  const { isDark, theme } = useAppTheme();
  const chip = metaChip(isDark);
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="link"
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={[
        styles.chip,
        {
          backgroundColor: tint ?? theme.containerBg,
          borderColor: chip.border,
        },
        Platform.OS !== "android" && { boxShadow: chip.shadows },
      ]}
    >
      <View
        style={[
          styles.chipBody,
          Platform.OS === "android" && {
            borderColor: theme.cardInnerLip,
            borderWidth: CHIP_EDGE,
            paddingHorizontal: 11 - 2 * CHIP_EDGE,
          },
        ]}
      >
        {children}
      </View>
    </Pressable>
  );
}

function LinkChip({ title, url }: { title?: string; url: string }) {
  const { theme } = useAppTheme();
  const label = title?.trim() || hostLabel(url);
  return (
    <ChipShell
      accessibilityLabel={`${label}, ${url}`}
      onPress={() => {
        const safe = safeLinkUrl(url);
        if (safe) {
          void openExternalUrl(safe);
        }
      }}
    >
      <SiteIcon url={url} size={14} />
      <Text
        numberOfLines={1}
        style={[styles.chipText, { color: theme.dividerText }]}
      >
        {label}
      </Text>
    </ChipShell>
  );
}

export function MentionChip({
  avatarUrl,
  username,
  actor,
}: {
  actor?: string;
  avatarUrl?: string | null;
  username: string;
}) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  return (
    <ChipShell
      accessibilityLabel={`Mentioned user ${username}`}
      onPress={() => {
        if (actor) {
          router.push({ params: { actor }, pathname: "/external-profile" });
        } else {
          router.push({ params: { username }, pathname: "/users/[username]" });
        }
      }}
      tint={isDark ? "rgba(59, 130, 246, 0.12)" : "rgba(59, 130, 246, 0.08)"}
    >
      <Image
        contentFit="cover"
        source={avatarUrl ? { uri: avatarUrl } : avatarPlaceholder}
        style={styles.mentionAvatar}
      />
      <Text
        numberOfLines={1}
        style={[styles.chipText, { color: theme.dividerText }]}
      >
        @{username}
      </Text>
    </ChipShell>
  );
}

export function TagChip({ tag }: { tag: string }) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  return (
    <ChipShell
      accessibilityLabel={`Hashtag ${tag}`}
      onPress={() => {
        router.push({ params: { tag }, pathname: "/hashtag/[tag]" });
      }}
      tint={isDark ? "rgba(255, 149, 0, 0.12)" : "rgba(255, 149, 0, 0.1)"}
    >
      <Hash color={theme.dividerText} size={14} />
      <Text
        numberOfLines={1}
        style={[styles.chipText, { color: theme.dividerText }]}
      >
        {tag}
      </Text>
    </ChipShell>
  );
}

function BioPiece({
  segment,
  textColor,
  textSize,
  titles,
}: {
  segment: BioSegment;
  textColor?: string;
  textSize?: { fontSize: number; lineHeight: number };
  titles: Record<string, string>;
}) {
  const { theme } = useAppTheme();
  switch (segment.type) {
    case "url": {
      return (
        <LinkChip
          title={segment.label ?? titles[segment.url]}
          url={segment.url}
        />
      );
    }
    case "mention": {
      return <MentionChip username={segment.username} actor={segment.actor} />;
    }
    case "tag": {
      return <TagChip tag={segment.tag} />;
    }
    default: {
      return (
        <Text
          style={[
            styles.text,
            textSize,
            { color: textColor ?? theme.inputText },
          ]}
        >
          {segment.text}
        </Text>
      );
    }
  }
}

export function BioContent({
  apiBase,
  bio,
  clampLength,
  clampLines,
  compactBlankLines = false,
  textColor,
  textSize,
  sourceSegments,
  sourceProvider,
  blueskyBio = false,
}: {
  blueskyBio?: boolean;
  sourceSegments?: TextSegment[];
  sourceProvider?: "bluesky" | "mastodon";
  apiBase: string;
  bio: string;
  // Long bodies collapse behind Show more/less, mirroring web's ~6-line
  // clamp. Cutting happens at segment boundaries so pills never split.
  clampLength?: number;
  // Web's `line-clamp-N`: collapse after this many laid-out lines, measured
  // against the body's own width. Takes precedence over clampLength.
  clampLines?: number;
  compactBlankLines?: boolean;
  // Plain-text ink override for dark scrims (the media viewer panel renders
  // white text on black in both themes). Chips keep their own treatment.
  textColor?: string;
  // Body type override (the gust caption is web's text-xs leading-relaxed).
  textSize?: { fontSize: number; lineHeight: number };
}) {
  const [expanded, setExpanded] = useRecyclingState(false, [bio]);
  const { theme } = useAppTheme();
  const window = useWindowDimensions();
  // Until the body reports its width, assume the feed card's text column
  // (the window less the avatar rail and card padding), so the first paint
  // is already close to the measured clamp.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const lineWidth = measuredWidth ?? Math.max(1, window.width - 88);
  const charsPerLine = estimateCharsPerLine(
    lineWidth,
    textSize?.fontSize ?? 14
  );
  const clampsAtAll = clampLines !== undefined || clampLength !== undefined;
  const full = useMemo<BioSegment[]>(() => {
    if (sourceProvider === "mastodon" && !sourceSegments) {
      return segmentBioContent(bio).map((segment): BioSegment =>
        segment.type === "mention"
          ? { type: "text", text: `@${segment.username}` }
          : segment
      );
    }
    const source = sourceSegments
      ? externalInlineSegments(sourceSegments, sourceProvider)
      : segmentBioContent(bio, blueskyBio);
    return compactBlankLines || clampsAtAll || sourceSegments
      ? source.map((segment) =>
          segment.type === "text"
            ? {
                ...segment,
                text: segment.text.replaceAll(/\r?\n(?:[\t ]*\r?\n)+/g, "\n"),
              }
            : segment
        )
      : source;
  }, [
    bio,
    blueskyBio,
    sourceProvider,
    sourceSegments,
    compactBlankLines,
    clampsAtAll,
  ]);
  // Web's line-clamp cuts at whole lines; the native port cuts at whole
  // segments instead, so a collapsed body never slices a pill or a line of
  // text in half the way the old maxHeight clip did. Show more appears only
  // when the budget actually drops nodes.
  const clamp = useMemo(() => {
    if (clampLines !== undefined) {
      return clampBioSegmentsByLines(full, clampLines, charsPerLine);
    }
    return clampLength === undefined
      ? null
      : clampBioSegments(full, clampLength);
  }, [charsPerLine, clampLength, clampLines, full]);
  const collapsed = clampsAtAll && !expanded;
  const segments = collapsed && clamp ? clamp.visible : full;
  const rows = useMemo(() => inlineContentRows(segments), [segments]);
  const showToggle = clampsAtAll && (clamp?.clamped ?? false);
  const [titles, setTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    if (sourceSegments || sourceProvider === "mastodon") {
      return;
    }
    const urls: string[] = [];
    for (const segment of full) {
      if (segment.type === "url" && !urls.includes(segment.url)) {
        urls.push(segment.url);
      }
    }
    const wanted = urls.slice(0, MAX_PREVIEW_PILLS);
    if (wanted.length === 0) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const cookie = await authClient.getCookie();
      const shared = { apiBase, cookie };
      const cached: Record<string, string> = {};
      const missing: string[] = [];
      for (const url of wanted) {
        const hit = popupCache.getFreshLinkPreview(url);
        if (hit) {
          cached[url] = hit.title;
        } else {
          missing.push(url);
        }
      }
      if (!cancelled && Object.keys(cached).length > 0) {
        // oxlint-disable-next-line react/set-state-in-effect -- cached titles paint instantly; the fetches below refresh the rest
        setTitles(cached);
      }
      for (const url of missing) {
        // eslint-disable-next-line no-await-in-loop -- previews resolve one at a time to bound concurrent network use
        const preview = await fetchLinkPreview(url, shared).catch(() => null);
        if (preview) {
          popupCache.setLinkPreview(url, preview);
          if (!cancelled) {
            // oxlint-disable-next-line react/set-state-in-effect -- each resolved title upgrades its pill as it lands
            setTitles((previous) => ({ ...previous, [url]: preview.title }));
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiBase, full, sourceSegments, sourceProvider]);

  return (
    <View
      onLayout={
        clampLines === undefined
          ? undefined
          : (event) => {
              const { width } = event.nativeEvent.layout;
              // Sub-pixel jitter must not re-run the clamp.
              if (width > 0 && Math.abs(width - (measuredWidth ?? 0)) >= 1) {
                setMeasuredWidth(width);
              }
            }
      }
      style={styles.body}
    >
      {rows.map((row, rowIndex) => (
        <View key={rowIndex} style={styles.wrap}>
          {row.map((segment, index) => (
            // Index keys are safe: segments derive deterministically from the
            // immutable bio string, so order never shuffles under a render.
            <BioPiece
              key={`${segment.type}-${index}`}
              segment={segment}
              textColor={textColor}
              textSize={textSize}
              titles={titles}
            />
          ))}
        </View>
      ))}
      {showToggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={4}
          onPress={(event) => {
            event.stopPropagation();
            setExpanded((value) => !value);
          }}
        >
          <Text style={[styles.expand, { color: theme.auxLink }]}>
            {expanded ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: POST_PILL_GAP },
  chip: {
    borderRadius: 9999,
    borderWidth: CHIP_EDGE,
    maxWidth: "100%",
  },
  chipBody: {
    alignItems: "center",
    borderRadius: 9999,
    flexDirection: "row",
    gap: 6,
    minHeight: 26 - 2 * CHIP_EDGE,
    maxWidth: "100%",
    paddingHorizontal: 10,
  },
  chipText: {
    flexShrink: 1,
    fontFamily: "SofiaProMed",
    fontSize: 12,
    fontWeight: "normal",
    maxWidth: 224,
  },
  expand: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
  },
  initialText: {
    fontFamily: "SofiaProBold",
    fontSize: 8,
    fontWeight: "normal",
  },
  initialTile: {
    alignItems: "center",
    borderRadius: 2,
    height: 14,
    justifyContent: "center",
    width: 14,
  },
  mentionAvatar: {
    borderRadius: 9999,
    height: 16,
    width: 16,
  },
  text: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    fontWeight: "normal",
    textAlignVertical: "center",
  },
  wrap: {
    alignItems: "center",
    gap: POST_PILL_GAP,
    flexDirection: "row",
    flexWrap: "wrap",
  },
});
