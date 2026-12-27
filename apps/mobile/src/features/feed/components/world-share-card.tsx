import { outlets, outletThemes } from "@asm/ui/lib/world-stories";
import type { Outlet, WorldStory } from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  ChevronUp,
  Link as LinkIcon,
  MessageCircle,
  User,
  X,
} from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { cachedFormatRelativeDate } from "@/features/feed/lib/feed-types";
import {
  embedImageUrl,
  worldOutletFromEmbed,
} from "@/features/feed/lib/link-embeds";
import type { LinkEmbed } from "@/features/feed/lib/link-embeds";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

export {
  extractWorldEmbed,
  worldOutletFromEmbed,
} from "@/features/feed/lib/link-embeds";

const LOGO_FILES: Partial<Record<Outlet, string>> = {
  anime: "anime.ico",
  guardian: "guardian.ico",
  hackernews: "hackernews.svg",
  insider: "insider.ico",
  science: "science.ico",
  toi: "toi.ico",
  verge: "verge.ico",
  wired: "wired.ico",
};

function storyDomain(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "");
  } catch {
    return null;
  }
}

// Native 1:1 port of web's WorldShareCard: tinted dual-border gradient card
// modeled on .hn-story-solid for all 16 World publishers.
export function WorldShareCard({
  embed,
  onRemove,
  story,
}: {
  embed?: LinkEmbed;
  onRemove?: () => void;
  story?: WorldStory;
}) {
  const { isDark, theme } = useAppTheme();
  const router = useRouter();
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const source: Outlet | null =
    story?.source ?? worldOutletFromEmbed(embed ?? null);
  if (!source) {
    return null;
  }

  const outletTheme = outletThemes[source];
  const ink = isDark ? outletTheme.inkDark : outletTheme.inkLight;
  const title = story?.title ?? embed?.title ?? "";
  const url = story?.url ?? embed?.url ?? "";
  const author = story?.author || embed?.worldAuthor || "";
  const published = story?.published ?? embed?.worldPublished ?? null;
  const points = story?.points ?? embed?.worldPoints ?? null;
  const comments = story?.comments ?? embed?.worldComments ?? null;
  const discussion = story?.discussion ?? embed?.worldDiscussion ?? null;
  const summary = story?.summary || embed?.description || "";
  const imageUrl = story?.image || embed?.imageUrl || null;
  const showImage = Boolean(imageUrl && failedImageUrl !== imageUrl);
  const name = outlets[source];
  const domain = storyDomain(url);
  const api = getApiBaseUrl();
  const hasChips = Boolean(author) || points !== null || comments !== null;
  let trailing = null;
  if (onRemove) {
    trailing = (
      <Pressable
        accessibilityLabel={`Remove ${name} story`}
        accessibilityRole="button"
        hitSlop={6}
        onPress={onRemove}
        style={styles.removeBtn}
      >
        <X color={theme.dividerText} size={16} />
      </Pressable>
    );
  } else if (published) {
    trailing = (
      <Text style={[styles.time, { color: theme.dividerText }]}>
        {cachedFormatRelativeDate(new Date(published).toISOString())}
      </Text>
    );
  }
  const chipStyle = [
    styles.chip,
    {
      backgroundColor: `${outletTheme.accent}${isDark ? "28" : "21"}`,
      borderColor: `${outletTheme.accent}3D`,
    },
  ];

  const imageFrameStyle = [
    styles.imageFrame,
    {
      backgroundColor: isDark ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.04)",
      borderColor: `${outletTheme.accent}42`,
    },
  ];
  const imageElement =
    showImage && imageUrl ? (
      <Image
        contentFit="cover"
        onError={() => setFailedImageUrl(imageUrl)}
        source={{ uri: embedImageUrl(api, imageUrl) }}
        style={styles.image}
      />
    ) : null;
  let media = null;
  if (imageElement) {
    media = onRemove ? (
      <View style={imageFrameStyle}>{imageElement}</View>
    ) : (
      <Pressable
        accessibilityLabel={title}
        accessibilityRole="link"
        onPress={() => {
          void openExternalUrl(url);
        }}
        style={imageFrameStyle}
      >
        {imageElement}
      </Pressable>
    );
  }

  return (
    <View
      style={[
        styles.card,
        {
          borderColor: `${outletTheme.accent}${isDark ? "47" : "42"}`,
          boxShadow: isDark
            ? "inset 0 0 0 1px rgba(255,255,255,0.06), inset 0 1px 2px rgba(255,255,255,0.05), 0 3px 8px rgba(0,0,0,0.2)"
            : "inset 0 0 0 1px rgba(255,255,255,0.9), inset 0 1px 2px rgba(255,255,255,0.95), 0 3px 8px rgba(0,0,0,0.08)",
        },
      ]}
    >
      <LinearGradient
        colors={
          isDark
            ? [outletTheme.darkTop, outletTheme.darkBottom]
            : [outletTheme.lightTop, outletTheme.lightBottom]
        }
        end={{ x: 0.5, y: 1 }}
        start={{ x: 0.5, y: 0 }}
        style={styles.gradient}
      >
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.logoTile}>
              {source === "toi" ? (
                <Text style={styles.toiMonogram}>TOI</Text>
              ) : (
                <Image
                  contentFit="contain"
                  source={{
                    uri: `${api}/world/${LOGO_FILES[source] ?? `${source}.png`}`,
                  }}
                  style={styles.logo}
                />
              )}
            </View>
            <Text numberOfLines={1} style={[styles.eyebrow, { color: ink }]}>
              {name.toUpperCase()}
            </Text>
          </View>
          {trailing}
        </View>

        {media}

        <View style={styles.titleRow}>
          <Pressable
            onPress={() => {
              void openExternalUrl(url);
            }}
            style={styles.titlePress}
          >
            <Text
              numberOfLines={onRemove ? 3 : 2}
              style={[styles.title, { color: theme.inputText }]}
            >
              {title}
            </Text>
          </Pressable>
          {domain ? (
            <View style={chipStyle}>
              <LinkIcon color={ink} size={11} />
              <Text numberOfLines={1} style={[styles.chipText, { color: ink }]}>
                {domain}
              </Text>
            </View>
          ) : null}
        </View>

        {summary ? (
          <Text
            numberOfLines={2}
            style={[styles.summary, { color: theme.dividerText }]}
          >
            {summary}
          </Text>
        ) : null}

        {hasChips ? (
          <View style={styles.chipsRow}>
            {author ? (
              <View style={chipStyle}>
                <User color={ink} size={11} />
                <Text
                  numberOfLines={1}
                  style={[styles.chipText, { color: ink }]}
                >
                  {author}
                </Text>
              </View>
            ) : null}
            {points === null ? null : (
              <View style={chipStyle}>
                <ChevronUp color={ink} size={12} />
                <Text style={[styles.chipText, { color: ink }]}>
                  {points} pts
                </Text>
              </View>
            )}
            {comments === null ? null : (
              <Pressable
                onPress={() => {
                  void openExternalUrl(discussion || url);
                }}
                style={chipStyle}
              >
                <MessageCircle color={ink} size={11} />
                <Text style={[styles.chipText, { color: ink }]}>
                  {comments} {comments === 1 ? "comment" : "comments"}
                </Text>
              </Pressable>
            )}
          </View>
        ) : null}

        <View
          style={[styles.footer, { borderTopColor: `${outletTheme.accent}2E` }]}
        >
          <Pressable
            onPress={() =>
              router.push({ pathname: "/world", params: { source } })
            }
            style={styles.footerLink}
          >
            <Text style={[styles.footerLinkText, { color: ink }]}>
              Browse {name} →
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              void openExternalUrl(url);
            }}
            style={styles.footerLink}
          >
            <ArrowUpRight color={ink} size={14} />
            <Text style={[styles.footerLinkText, { color: ink }]}>
              View original
            </Text>
          </Pressable>
        </View>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  chip: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    maxWidth: 160,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  chipText: { fontFamily: "SofiaProMed", fontSize: 11 },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  eyebrow: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 10,
    letterSpacing: 0.6,
  },
  footer: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 2,
    paddingTop: 8,
  },
  footerLink: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    paddingVertical: 2,
  },
  footerLinkText: { fontFamily: "SofiaProMed", fontSize: 12 },
  gradient: { gap: 8, padding: 12 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  headerLeft: { alignItems: "center", flex: 1, flexDirection: "row", gap: 8 },
  image: { height: "100%", width: "100%" },
  imageFrame: {
    aspectRatio: 16 / 9,
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    width: "100%",
  },
  logo: { borderRadius: 2, height: "100%", width: "100%" },
  logoTile: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 6,
    height: 20,
    justifyContent: "center",
    overflow: "hidden",
    padding: 2,
    width: 20,
  },
  removeBtn: {
    alignItems: "center",
    borderRadius: 9999,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  summary: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 17 },
  time: { fontFamily: "SofiaProReg", fontSize: 11 },
  title: { fontFamily: "SofiaProBold", fontSize: 14, lineHeight: 19 },
  titlePress: { flex: 1, minWidth: 140 },
  titleRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  toiMonogram: {
    color: "#dc2626",
    fontFamily: "SofiaProBold",
    fontSize: 7,
    letterSpacing: -0.3,
  },
});
