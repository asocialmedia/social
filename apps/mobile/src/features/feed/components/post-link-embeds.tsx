import { useMappingHelper, useRecyclingState } from "@shopify/flash-list";
// Link preview cards below post content, ported from web's posts/embeds
// suite (PostLinkEmbeds + YouTubeEmbed + EmbedCard). Payloads arrive
// pre-validated (see lib/link-embeds); thumbnails always go through the
// SSRF-guarded proxy rooted at the API base. Taps open the origin URL
// externally: mobile has no iframe player, so the YouTube facade links out
// instead of swapping in a youtube-nocookie player.
import { Image } from "expo-image";
import { ArrowUpRight, Play } from "lucide-react-native";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import noMediaImage from "@/assets/images/nomedia.png";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { useAppTheme } from "@/theme";

import { hostLabel, safeLinkUrl } from "../../home/components/profile-utils";
import type { LinkEmbed } from "../lib/link-embeds";
import { embedImageUrl, youtubeEmbedThumbnail } from "../lib/link-embeds";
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
          borderTopColor: isDark
            ? "rgba(255,255,255,0.18)"
            : "rgba(255,255,255,0.95)",
        }
      : { boxShadow: isDark ? EMBED_PANEL_SHADOWS_DARK : EMBED_PANEL_SHADOWS }),
  };
}

function YouTubeFacade({
  apiBase,
  compact = false,
  embed,
}: {
  apiBase: string;
  compact?: boolean;
  embed: LinkEmbed;
}) {
  const { isDark, theme } = useAppTheme();
  const [thumbFailed, setThumbFailed] = useRecyclingState(false, [
    embed.url,
    embed.imageUrl,
  ]);
  const thumbnail = youtubeEmbedThumbnail(embed.videoId);
  if (!thumbnail) {
    return null;
  }
  return (
    <Pressable
      accessibilityLabel={`Open video: ${embed.title}`}
      accessibilityRole="link"
      onPress={() => openEmbedUrl(embed.url)}
      style={[styles.panel, panelStyle(isDark, theme.cardBg)]}
    >
      <View style={styles.ytHead}>
        <View style={styles.ytBadge}>
          <Play color="#ffffff" fill="#ffffff" size={8} />
        </View>
        <Text
          numberOfLines={1}
          style={[styles.siteName, { color: theme.dividerText }]}
        >
          {embed.videoAuthor ?? embed.siteName ?? "YouTube"}
        </Text>
      </View>
      {compact ? null : (
        <View style={styles.ytThumbWrap}>
          {thumbFailed ? null : (
            <Image
              accessibilityLabel=""
              cachePolicy="memory-disk"
              recyclingKey={embed.url}
              contentFit="cover"
              onError={() => setThumbFailed(true, true)}
              source={{ uri: embedImageUrl(apiBase, thumbnail) }}
              style={styles.ytThumb}
            />
          )}
          <View pointerEvents="none" style={styles.ytScrim} />
          <View style={styles.ytPlay}>
            <Play
              color="#ffffff"
              fill="#ffffff"
              size={22}
              style={styles.playNudge}
            />
          </View>
        </View>
      )}
      <Text
        numberOfLines={compact ? 1 : 2}
        style={[
          styles.ytTitle,
          compact && styles.ytTitleCompact,
          { color: theme.inputText },
        ]}
      >
        {embed.title}
      </Text>
    </Pressable>
  );
}

function EmbedBadge({
  siteIconUrl,
  url,
}: {
  siteIconUrl?: string | null;
  url: string;
}) {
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
  if (siteIconUrl) {
    return (
      <View style={styles.badgeTileLight}>
        <Image
          accessibilityLabel=""
          contentFit="contain"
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
  // Reserve the same thumbnail in both layouts, even when the proxy fails.
  const thumbnail = embed.imageUrl
    ? { uri: embedImageUrl(apiBase, embed.imageUrl) }
    : null;
  const imageSource = thumbFailed ? noMediaImage : thumbnail;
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
              recyclingKey={embed.url}
              contentFit="cover"
              onError={() => setThumbFailed(true, true)}
              source={imageSource}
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
            recyclingKey={embed.url}
            contentFit="cover"
            onError={() => setThumbFailed(true, true)}
            source={imageSource}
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
  largeMedia = false,
  siteIconUrl,
}: {
  apiBase: string;
  compact?: boolean;
  embeds: LinkEmbed[];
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
            <YouTubeFacade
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
  ytBadge: {
    alignItems: "center",
    backgroundColor: "#ff0000",
    borderRadius: 2,
    height: 16,
    justifyContent: "center",
    width: 24,
  },
  ytHead: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingBottom: 8,
    paddingHorizontal: 12,
    paddingTop: 12,
  },
  ytPlay: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    borderRadius: 9999,
    height: 56,
    justifyContent: "center",
    left: "50%",
    marginLeft: -28,
    marginTop: -28,
    position: "absolute",
    top: "50%",
    width: 56,
  },
  ytScrim: {
    backgroundColor: "rgba(0, 0, 0, 0.25)",
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  ytThumb: {
    height: "100%",
    width: "100%",
  },
  ytThumbWrap: {
    aspectRatio: 16 / 9,
    backgroundColor: "#000000",
    position: "relative",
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
  ytTitleCompact: {
    paddingTop: 0,
  },
});
