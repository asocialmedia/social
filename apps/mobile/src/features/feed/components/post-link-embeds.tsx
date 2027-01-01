import { useMappingHelper, useRecyclingState } from "@shopify/flash-list";
// Link preview cards below post content, ported from web's posts/embeds
// suite (PostLinkEmbeds + YouTubeEmbed + EmbedCard). Payloads arrive
// pre-validated (see lib/link-embeds); thumbnails always go through the
// SSRF-guarded proxy rooted at the API base. The YouTube WebView is only
// loaded after an explicit play request.
import { Image } from "expo-image";
import { ArrowUpRight, Play } from "lucide-react-native";
import { lazy, Suspense, useCallback, useState } from "react";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
} from "@/components/surface/recipes";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { hostLabel, safeLinkUrl } from "../../home/components/profile-utils";
import type { LinkEmbed } from "../lib/link-embeds";
import {
  embedImageUrl,
  isSafeYoutubeId,
  youtubeEmbedThumbnail,
} from "../lib/link-embeds";
import { SiteIcon } from "./site-icon";

// `.embed-panel-3d` panel recipe, light + dark.
const EMBED_PANEL_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.7), inset 0 1px 2px rgba(255, 255, 255, 0.8), inset 0 -1px 2px rgba(0, 0, 0, 0.03), 0 1px 2px rgba(0, 0, 0, 0.05), 0 3px 8px rgba(0, 0, 0, 0.06)";
const EMBED_PANEL_SHADOWS_DARK =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.08), inset 0 1px 2px rgba(255, 255, 255, 0.06), inset 0 -1px 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.18), 0 3px 8px rgba(0, 0, 0, 0.15)";

function openEmbedUrl(url: string): void {
  const safe = safeLinkUrl(url);
  if (safe) {
    void openExternalUrl(safe);
  }
}

function panelStyle(isDark: boolean, cardBg: string) {
  return {
    backgroundColor: cardBg,
    borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.12)",
    borderWidth: 1,
    // Preserve the lip without drawing five blurred shadows per scrolling preview.
    ...(Platform.OS === "android"
      ? {
          elevation: 2,
          boxShadow: isDark
            ? "inset 0 1px 0 rgba(255,255,255,0.08)"
            : "inset 0 1px 0 rgba(255,255,255,0.95)",
        }
      : { boxShadow: isDark ? EMBED_PANEL_SHADOWS_DARK : EMBED_PANEL_SHADOWS }),
  };
}

const YouTubePlayer = lazy(() => import("./youtube-player"));

// Simple Icons' YouTube mark with an opaque triangle in both themes.
function YouTubeIcon() {
  return (
    <Svg width={22} height={16} viewBox="0 3.5 24 17">
      <Path
        fill="#ff0033"
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814z"
      />
      <Path fill="#ffffff" d="M9.545 15.568V8.432L15.818 12z" />
    </Svg>
  );
}

function YouTubeEmbed({
  apiBase,
  compact = false,
  embed,
  postId,
}: {
  apiBase: string;
  compact?: boolean;
  embed: LinkEmbed;
  postId?: string;
}) {
  const { isDark, theme } = useAppTheme();
  const { videoId } = embed;
  const [thumbFailed, setThumbFailed] = useRecyclingState(false, [videoId]);
  const [mode, setMode] = useRecyclingState<"poster" | "player" | "error">(
    "poster",
    [videoId, postId, embed.url]
  );
  const handleClose = useCallback(() => setMode("poster"), [setMode]);
  const handleError = useCallback(() => setMode("error"), [setMode]);
  const thumbnail = youtubeEmbedThumbnail(videoId);
  if (!isSafeYoutubeId(videoId) || !thumbnail) {
    return null;
  }
  return (
    <View style={[styles.panel, panelStyle(isDark, theme.cardBg)]}>
      <Pressable
        accessibilityLabel={`Open on YouTube: ${embed.title}`}
        accessibilityRole="link"
        onPress={(event) => {
          event.stopPropagation();
          openEmbedUrl(embed.url);
        }}
        style={styles.ytHead}
      >
        <YouTubeIcon />
        <Text
          numberOfLines={1}
          style={[styles.siteName, { color: theme.dividerText }]}
        >
          {embed.videoAuthor ?? embed.siteName ?? "YouTube"}
        </Text>
        <ArrowUpRight color={theme.dividerText} size={14} />
      </Pressable>
      {mode === "player" ? (
        // Native player taps must not also activate the surrounding post link.
        <View
          onStartShouldSetResponder={() => true}
          style={[styles.ytThumbWrap, { alignItems: "stretch" }]}
        >
          <Suspense fallback={null}>
            <YouTubePlayer
              videoId={videoId}
              postId={postId}
              onClose={handleClose}
              onError={handleError}
            />
          </Suspense>
        </View>
      ) : (
        <Pressable
          accessibilityLabel={`${mode === "error" ? "Retry video" : "Play video"}: ${embed.title}`}
          accessibilityRole="button"
          onPress={(event) => {
            event.stopPropagation();
            setMode("player");
          }}
          style={compact ? styles.ytCompact : styles.ytThumbWrap}
        >
          {({ pressed }) => (
            <>
              {!compact && !thumbFailed ? (
                <Image
                  accessibilityLabel=""
                  cachePolicy="memory-disk"
                  recyclingKey={videoId}
                  contentFit="cover"
                  onError={() => setThumbFailed(true)}
                  source={{ uri: embedImageUrl(apiBase, thumbnail) }}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              {compact ? null : (
                <View pointerEvents="none" style={styles.ytScrim} />
              )}
              <Gradient3D
                colors={pressed ? ORANGE_PRESSED_GRADIENT : ORANGE_GRADIENT}
                shadows={ORANGE_BUTTON_SHADOWS}
                style={[
                  compact ? styles.ytSmallPlay : styles.ytPlay,
                  pressed && styles.ytPressed,
                ]}
              >
                <Play
                  color="#ffffff"
                  fill="#ffffff"
                  size={compact ? 14 : 22}
                  style={styles.playNudge}
                />
              </Gradient3D>
              {mode === "error" ? (
                <Text
                  style={[
                    styles.ytRetry,
                    { color: compact ? theme.inputText : "#ffffff" },
                  ]}
                >
                  Couldn’t load video. Tap to retry
                </Text>
              ) : null}
              {compact && mode !== "error" ? (
                <Text
                  numberOfLines={1}
                  style={[styles.ogTitle, { color: theme.inputText, flex: 1 }]}
                >
                  {embed.title}
                </Text>
              ) : null}
            </>
          )}
        </Pressable>
      )}
      {!compact || mode === "player" ? (
        <Text
          numberOfLines={2}
          style={[styles.ytTitle, { color: theme.inputText }]}
        >
          {embed.title}
        </Text>
      ) : null}
    </View>
  );
}

function EmbedBadge({
  siteIconUrl,
  url,
}: {
  siteIconUrl?: string | null;
  url: string;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  // Explicit null suppresses site artwork for sources that disallow lookups.
  if (siteIconUrl === null) {
    return null;
  }
  if (siteIconUrl?.endsWith("/toi.ico")) {
    return (
      <View style={styles.badgeTileLight}>
        <Text style={styles.toiText}>TOI</Text>
      </View>
    );
  }
  if (siteIconUrl && failedUri !== siteIconUrl) {
    return (
      <View style={styles.badgeTileLight}>
        <Image
          accessibilityLabel=""
          contentFit="contain"
          onError={() => setFailedUri(siteIconUrl)}
          source={{ uri: siteIconUrl }}
          style={styles.badgeImg}
        />
      </View>
    );
  }
  return <SiteIcon url={url} />;
}

export function LinkEmbedCard({
  hero,
  apiBase,
  compact = false,
  embed,
  largeMedia = false,
  siteIconUrl,
}: {
  apiBase: string;
  compact?: boolean;
  embed: LinkEmbed;
  hero?: ReactNode;
  largeMedia?: boolean;
  siteIconUrl?: string | null;
}) {
  const { isDark, theme } = useAppTheme();
  const [thumbFailed, setThumbFailed] = useRecyclingState(false, [
    embed.url,
    embed.imageUrl,
  ]);
  // A failed preview is a text link. Recycled cards can try the next URL.
  const thumbnail =
    !thumbFailed && embed.imageUrl
      ? { uri: embedImageUrl(apiBase, embed.imageUrl) }
      : null;
  const host = hostLabel(embed.url);
  const siteLabel = embed.siteName || host || "Link";
  const showHost = Boolean(
    host && host.toLowerCase() !== siteLabel.toLowerCase()
  );

  if ((hero || (largeMedia && thumbnail)) && !compact) {
    return (
      <Pressable
        accessibilityLabel={`Open link: ${embed.title}`}
        accessibilityRole="link"
        onPress={() => openEmbedUrl(embed.url)}
        style={[styles.panel, panelStyle(isDark, theme.cardBg)]}
      >
        {hero ?? (
          <View
            style={[
              styles.ogHeroWrap,
              {
                backgroundColor: isDark
                  ? "rgba(255,255,255,0.04)"
                  : "rgba(0,0,0,0.04)",
                borderBottomColor: isDark
                  ? "rgba(255,255,255,0.1)"
                  : "rgba(0,0,0,0.08)",
              },
            ]}
          >
            <Image
              accessibilityLabel=""
              cachePolicy="memory-disk"
              recyclingKey={embed.imageUrl ?? embed.url}
              contentFit="cover"
              onError={() => setThumbFailed(true)}
              source={thumbnail}
              style={styles.ogHero}
            />
          </View>
        )}
        <View style={styles.ogHeroBody}>
          <View style={styles.ogHead}>
            <EmbedBadge siteIconUrl={siteIconUrl} url={embed.url} />
            <Text
              numberOfLines={1}
              style={[styles.siteName, { color: theme.dividerText }]}
            >
              {siteLabel}
              {showHost ? ` · ${host}` : ""}
            </Text>
            <ArrowUpRight color={theme.dividerText} size={14} />
          </View>
          <Text
            numberOfLines={2}
            style={[styles.ogHeroTitle, { color: theme.inputText }]}
          >
            {embed.title}
          </Text>
          {embed.description ? (
            <Text
              numberOfLines={2}
              style={[styles.ogDesc, { color: theme.dividerText }]}
            >
              {embed.description}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={`Open link: ${embed.title}`}
      accessibilityRole="link"
      onPress={() => openEmbedUrl(embed.url)}
      style={[styles.panel, panelStyle(isDark, theme.cardBg)]}
    >
      <View style={[styles.ogRow, compact && styles.ogRowCompact]}>
        <View style={styles.ogBody}>
          <View style={styles.ogHead}>
            <EmbedBadge siteIconUrl={siteIconUrl} url={embed.url} />
            <Text
              numberOfLines={1}
              style={[styles.siteName, { color: theme.dividerText }]}
            >
              {siteLabel}
              {showHost ? ` · ${host}` : ""}
            </Text>
            <ArrowUpRight color={theme.dividerText} size={13} />
          </View>
          <Text
            numberOfLines={compact ? 1 : 2}
            style={[styles.ogTitle, { color: theme.inputText }]}
          >
            {embed.title}
          </Text>
          {compact || !embed.description ? null : (
            <Text
              numberOfLines={2}
              style={[styles.ogDesc, { color: theme.dividerText }]}
            >
              {embed.description}
            </Text>
          )}
        </View>
        {thumbnail ? (
          <Image
            accessibilityLabel=""
            cachePolicy="memory-disk"
            recyclingKey={embed.imageUrl ?? embed.url}
            contentFit="cover"
            onError={() => setThumbFailed(true, true)}
            source={thumbnail}
            style={compact ? styles.ogThumbCompact : styles.ogThumb}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

export function PostLinkEmbeds({
  apiBase,
  compact = false,
  embeds,
  postId,
  largeMedia = false,
  siteIconUrl,
}: {
  apiBase: string;
  compact?: boolean;
  embeds: LinkEmbed[];
  postId?: string;
  largeMedia?: boolean;
  siteIconUrl?: string | null;
}) {
  const { getMappingKey } = useMappingHelper();
  if (embeds.length === 0) {
    return null;
  }
  return (
    <View style={styles.column}>
      {embeds
        .slice(0, 5)
        .map((embed, index) =>
          embed.type === "youtube" && embed.videoId ? (
            <YouTubeEmbed
              postId={postId}
              apiBase={apiBase}
              compact={compact}
              embed={embed}
              key={getMappingKey(embed.url, index)}
            />
          ) : (
            <LinkEmbedCard
              apiBase={apiBase}
              compact={compact}
              embed={embed}
              key={getMappingKey(embed.url, index)}
              largeMedia={largeMedia}
              siteIconUrl={siteIconUrl}
            />
          )
        )}
    </View>
  );
}

const styles = StyleSheet.create({
  badgeImg: {
    borderRadius: 2,
    height: "100%",
    width: "100%",
  },
  badgeLetter: {
    fontFamily: "SofiaProBold",
    fontSize: 9,
    fontWeight: "normal",
  },
  badgeTile: {
    alignItems: "center",
    borderRadius: 2,
    height: 16,
    justifyContent: "center",
    width: 16,
  },
  badgeTileLight: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 4,
    height: 16,
    justifyContent: "center",
    overflow: "hidden",
    padding: 1,
    width: 16,
  },
  column: {
    gap: 8,
  },
  ogBody: {
    flex: 1,
    minWidth: 0,
  },
  ogDesc: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    marginTop: 2,
  },
  ogHead: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  ogHero: {
    height: "100%",
    width: "100%",
  },
  ogHeroBody: {
    gap: 4,
    padding: 12,
  },
  ogHeroTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 15,
    fontWeight: "normal",
    lineHeight: 20,
  },
  ogHeroWrap: {
    aspectRatio: 16 / 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    width: "100%",
  },
  ogRow: {
    alignItems: "stretch",
    flexDirection: "row",
    gap: 12,
    padding: 12,
  },
  ogRowCompact: {
    alignItems: "center",
    padding: 8,
  },
  ogThumb: {
    borderRadius: 8,
    height: 80,
    width: 80,
  },
  ogThumbCompact: {
    borderRadius: 8,
    height: 56,
    width: 56,
  },
  ogTitle: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 18,
    marginTop: 4,
  },
  panel: {
    borderRadius: 14,
    overflow: "hidden",
  },
  playNudge: {
    marginLeft: 2,
  },
  siteName: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    fontWeight: "normal",
    minWidth: 0,
  },
  toiText: {
    color: "#dc2626",
    fontFamily: "SofiaProBold",
    fontSize: 6.5,
    letterSpacing: -0.3,
  },
  ytHead: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingBottom: 8,
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  ytCompact: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  ytPlay: { height: 52, width: 52 },
  ytSmallPlay: { height: 30, width: 30 },
  ytPressed: { transform: [{ translateY: 1 }] },
  ytRetry: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    marginTop: 8,
    flexShrink: 1,
  },
  ytScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0, 0, 0, 0.25)",
  },
  ytThumbWrap: {
    aspectRatio: 16 / 9,
    minHeight: 200,
    backgroundColor: "#000000",
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
  },
  ytTitle: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
    fontWeight: "normal",
    lineHeight: 18,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
