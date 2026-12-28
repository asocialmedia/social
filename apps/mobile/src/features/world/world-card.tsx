import {
  outlets,
  outletThemes,
  worldImageUrl,
} from "@asm/ui/lib/world-stories";
import type { Outlet, WorldStory } from "@asm/ui/lib/world-stories";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  ChevronUp,
  Hash,
  MessageCircle,
  Repeat2,
  Rss,
  Share2,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  well3d,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { useComposerStore } from "@/features/composer/state/composer-store";
import { ViewCount } from "@/features/feed/components/post-actions";
import { ArticleShareSheet } from "@/features/feed/components/share-sheet";
import {
  embedImageUrl,
  youtubeEmbedThumbnail,
} from "@/features/feed/lib/link-embeds";
import type { LinkEmbed } from "@/features/feed/lib/link-embeds";
import { resolverForApiBase } from "@/features/feed/lib/use-link-previews";
import { timeAgo } from "@/features/hackernews/components/hn-story-card";
import { chip3d } from "@/features/messages/lib/message-recipes";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

export const logoFiles: Partial<Record<Outlet, string>> = {
  guardian: "guardian.ico",
  toi: "toi.ico",
  verge: "verge.ico",
  wired: "wired.ico",
  insider: "insider.ico",
  anime: "anime.ico",
  science: "science.ico",
  hackernews: "hackernews.svg",
};

function storyHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./iu, "");
  } catch {
    return "";
  }
}

export function WorldCard({
  story,
  now,
  saved,
  onSave,
  onVisit,
}: {
  story: WorldStory;
  now: number;
  saved?: boolean;
  onSave: () => void;
  onVisit?: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const chip = chip3d(isDark);
  const well = well3d(isDark);
  const [sharing, setSharing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [preview, setPreview] = useState<LinkEmbed | null>();
  const { source, title, url, media, author } = story;
  const name = outlets[source];
  const { accent } = outletThemes[source];
  const api = getApiBaseUrl();
  const preferPreview = source === "bbc" || source === "atlantic";
  const imageMissing = story.imageStatus === "missing";
  const imageReady = story.imageStatus === "ready";
  const needsPreview =
    (!imageMissing && (preferPreview || !story.image)) ||
    story.summary.length < 100 ||
    (!imageMissing && failed.length > 0);

  useEffect(() => {
    if (!needsPreview) {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        const result = await resolverForApiBase()
          .load(url)
          .catch(() => null);
        if (active) {
          setPreview(result);
        }
      })();
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [needsPreview, url]);

  const alternative =
    preview?.imageUrl ?? youtubeEmbedThumbnail(preview?.videoId);
  const guarded = worldImageUrl(story.key);
  const image =
    !imageMissing &&
    (imageReady || story.image || alternative) &&
    !failed.includes(guarded)
      ? guarded
      : undefined;
  const thumbnail = image ? embedImageUrl(api, image) : undefined;
  // Only reserve a skeleton when RSS or the thumbnail cache confirms an image
  // exists; text-only posts stay compact until a real preview image arrives.
  const reserveImage =
    !imageMissing &&
    !failed.includes(guarded) &&
    (imageReady || Boolean(story.image));
  const summary =
    preview?.description && preview.description.length > story.summary.length
      ? preview.description
      : story.summary;
  const caption = `${title} — ${name}`;
  const host = storyHost(url);
  const metaParts: string[] = [];
  if (host) {
    metaParts.push(host);
  }
  if (author && author.length <= 36) {
    metaParts.push(author);
  }
  metaParts.push(timeAgo(story.published / 1000, now));
  const visibleTags = story.tags.slice(0, 3);
  const hasDiscussion =
    Boolean(story.discussion) &&
    (source === "lobsters" || source === "hackernews");

  function visit() {
    onVisit?.();
    void openExternalUrl(url);
  }

  function post() {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    useComposerStore.getState().openWithContext({ kind: "world", story });
  }

  const photo =
    thumbnail || (reserveImage && !failed.includes(guarded)) ? (
      <View
        style={[
          styles.mediaFrame,
          {
            backgroundColor: well.background,
            borderColor: well.border,
            boxShadow: well.shadows,
          },
        ]}
      >
        {thumbnail && image ? (
          <Image
            style={StyleSheet.absoluteFill}
            source={{ uri: thumbnail }}
            transition={260}
            contentFit="cover"
            onError={() => setFailed((previous) => [...previous, image])}
          />
        ) : null}
      </View>
    ) : null;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.containerBg,
          borderBottomColor: theme.cardBorder,
        },
      ]}
    >
      <View style={[styles.accentRail, { backgroundColor: accent }]} />

      <View style={styles.headerRow}>
        <View style={[styles.logoFrame, { boxShadow: chip.shadows }]}>
          {source === "toi" ? (
            <Text style={styles.toiMonogram}>TOI</Text>
          ) : (
            <Image
              source={{
                uri: `${api}/world/${logoFiles[source] ?? `${source}.png`}`,
              }}
              style={styles.logo}
              contentFit="contain"
            />
          )}
        </View>
        <View style={styles.headerCopy}>
          <View style={styles.nameRow}>
            <Text
              numberOfLines={1}
              style={[styles.name, { color: theme.inputText }]}
            >
              {name}
            </Text>
            <Rss color="#f97316" size={14} strokeWidth={2.5} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.meta, { color: theme.dividerText }]}
          >
            {metaParts.join(" · ")}
          </Text>
        </View>
        <IconButton3D
          icon={saved ? BookmarkCheck : Bookmark}
          accessibilityLabel={saved ? "Remove bookmark" : "Save story"}
          disabled={Boolean(user) && saved === undefined}
          onPress={() => (user ? onSave() : router.push("/(auth)/login"))}
        />
      </View>

      <View style={styles.bodyColumn}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Open ${title}`}
          onPress={visit}
          style={styles.body}
        >
          <Text style={[styles.title, { color: theme.inputText }]}>
            {title}
          </Text>
          {summary ? (
            <Text
              numberOfLines={expanded || summary.length <= 240 ? undefined : 4}
              style={[styles.summary, { color: theme.dividerText }]}
            >
              {summary}
            </Text>
          ) : null}
          {photo}
          {visibleTags.length > 0 ? (
            <View style={styles.chipsRow}>
              {visibleTags.map((tag) => (
                <View
                  key={tag}
                  style={[
                    styles.metaChip,
                    {
                      backgroundColor: chip.background,
                      borderColor: chip.border,
                      boxShadow: chip.shadows,
                    },
                  ]}
                >
                  <Hash color={theme.dividerText} size={12} />
                  <Text style={[styles.tagText, { color: theme.dividerText }]}>
                    {tag}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {story.alsoCoveredBy?.length ? (
            <View
              style={[
                styles.clusterChip,
                {
                  backgroundColor: chip.background,
                  borderColor: chip.border,
                  boxShadow: chip.shadows,
                },
              ]}
            >
              <View style={styles.clusterLogos}>
                {story.alsoCoveredBy.slice(0, 3).map((outlet, index) => (
                  <View
                    key={outlet}
                    style={[
                      styles.clusterLogoTile,
                      index > 0 ? styles.clusterLogoOverlap : null,
                    ]}
                  >
                    {outlet === "toi" ? (
                      <Text style={styles.clusterToi}>T</Text>
                    ) : (
                      <Image
                        contentFit="contain"
                        source={{
                          uri: `${api}/world/${logoFiles[outlet] ?? `${outlet}.png`}`,
                        }}
                        style={styles.logo}
                      />
                    )}
                  </View>
                ))}
              </View>
              <Text
                numberOfLines={1}
                style={[styles.clusterText, { color: theme.dividerText }]}
              >
                Also covered by{" "}
                {story.alsoCoveredBy
                  .slice(0, 2)
                  .map((outlet) => outlets[outlet])
                  .join(", ")}
                {story.alsoCoveredBy.length > 2
                  ? ` +${story.alsoCoveredBy.length - 2}`
                  : ""}
              </Text>
            </View>
          ) : null}
        </Pressable>

        {summary.length > 240 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setExpanded((value) => !value)}
          >
            <Text style={[styles.expandText, { color: theme.inputText }]}>
              {expanded ? "Show less" : "Show more"}
            </Text>
          </Pressable>
        ) : null}

        {media ? (
          <Pressable
            accessibilityRole="link"
            onPress={visit}
            style={styles.mediaLink}
          >
            <Text style={[styles.expandText, { color: accent }]}>
              Open {media.kind} at {name}
            </Text>
            <ArrowUpRight color={accent} size={14} />
          </Pressable>
        ) : null}

        <View style={styles.footer}>
          <View style={styles.footerLead}>
            {story.points === undefined ? null : (
              <View
                style={[
                  styles.pointsPill,
                  {
                    backgroundColor: chip.background,
                    borderColor: chip.border,
                    boxShadow: chip.shadows,
                  },
                ]}
              >
                <ChevronUp color="#f97316" size={14} />
                <Text style={[styles.pointsText, { color: theme.inputText }]}>
                  {story.points} pts
                </Text>
              </View>
            )}
            {hasDiscussion ? (
              <SettingsButton
                label={`Discussion${story.comments === undefined ? "" : ` · ${story.comments}`}`}
                leadingIcon={MessageCircle}
                onPress={() =>
                  story.discussion ? openExternalUrl(story.discussion) : visit()
                }
                radius={12}
                size="sm"
                tone="surface"
              />
            ) : (
              <Pressable accessibilityRole="link" onPress={visit}>
                <Gradient3D
                  colors={ORANGE_GRADIENT}
                  radius={12}
                  shadows={orangeSurfaceShadows(isDark)}
                  style={styles.orangeButton}
                >
                  <Text style={styles.orangeButtonText}>Read article</Text>
                  <ArrowUpRight color="#ffffff" size={14} />
                </Gradient3D>
              </Pressable>
            )}
            {story.viewCount === undefined ? null : (
              <ViewCount label="Publisher views" count={story.viewCount} />
            )}
          </View>
          <View style={styles.footerActions}>
            <Pressable
              accessibilityLabel="Post to feed"
              accessibilityRole="button"
              onPress={post}
            >
              <Gradient3D
                colors={ORANGE_GRADIENT}
                radius={12}
                shadows={orangeSurfaceShadows(isDark)}
                style={styles.orangeButton}
              >
                <Repeat2 color="#ffffff" size={14} />
                <Text style={styles.orangeButtonText}>Post to feed</Text>
              </Gradient3D>
            </Pressable>
            <IconButton3D
              icon={Share2}
              accessibilityLabel="Share"
              onPress={() => setSharing(true)}
            />
          </View>
        </View>
      </View>

      {sharing ? (
        <ArticleShareSheet
          article={{ url, caption, thumbnail }}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  accentRail: { bottom: 0, left: 0, position: "absolute", top: 0, width: 3 },
  body: { gap: 10 },
  bodyColumn: { gap: 10, paddingLeft: 52 },
  card: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    position: "relative",
  },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  clusterChip: {
    alignItems: "center",
    alignSelf: "flex-start",
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  clusterLogoOverlap: { marginLeft: -5 },
  clusterLogoTile: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 9999,
    height: 16,
    justifyContent: "center",
    overflow: "hidden",
    padding: 1.5,
    width: 16,
  },
  clusterLogos: { alignItems: "center", flexDirection: "row" },
  clusterText: { fontFamily: "SofiaProMed", fontSize: 11 },
  clusterToi: { color: "#dc2626", fontFamily: "SofiaProBold", fontSize: 8 },
  expandText: { fontFamily: "SofiaProBold", fontSize: 13 },
  footer: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
    marginTop: 2,
  },
  footerActions: { alignItems: "center", flexDirection: "row", gap: 6 },
  footerLead: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  orangeButton: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  orangeButtonText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  pointsPill: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    height: 36,
    paddingHorizontal: 12,
  },
  headerCopy: { flex: 1, gap: 2, minWidth: 0 },
  headerRow: { alignItems: "center", flexDirection: "row", gap: 12 },
  logo: { borderRadius: 4, height: "100%", width: "100%" },
  logoFrame: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 9999,
    height: 40,
    justifyContent: "center",
    overflow: "hidden",
    padding: 6,
    width: 40,
  },
  mediaFrame: {
    aspectRatio: 16 / 9,
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
    width: "100%",
  },
  mediaLink: { alignItems: "center", flexDirection: "row", gap: 4 },
  meta: { fontFamily: "SofiaProReg", fontSize: 12 },
  metaChip: {
    alignItems: "center",
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  name: { flexShrink: 1, fontFamily: "SofiaProBold", fontSize: 14 },
  nameRow: { alignItems: "center", flexDirection: "row", gap: 6 },
  pointsText: {
    fontFamily: "SofiaProBold",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  summary: { fontFamily: "SofiaProReg", fontSize: 14, lineHeight: 20 },
  tagText: { fontFamily: "SofiaProMed", fontSize: 11 },
  title: { fontFamily: "SofiaProBold", fontSize: 17, lineHeight: 22 },
  toiMonogram: {
    color: "#dc2626",
    fontFamily: "SofiaProBold",
    fontSize: 11,
    letterSpacing: -0.4,
  },
});
