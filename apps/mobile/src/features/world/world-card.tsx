import { outlets } from "@asm/ui/lib/world-stories";
import type { WorldStory, Outlet } from "@asm/ui/lib/world-stories";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  MessageCircle,
  Pause,
  Play,
  Repeat2,
  Share2,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TextStyle } from "react-native";

import { IconButton3D } from "@/components/surface/icon-button-3d";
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
const headlines: Record<Outlet, TextStyle> = {
  guardian: { fontSize: 18, lineHeight: 23 },
  toi: { fontSize: 22, lineHeight: 27 },
  verge: { fontWeight: "900", fontSize: 23, lineHeight: 27 },
  wired: { fontSize: 19 },
  insider: { borderLeftWidth: 2, borderLeftColor: "#0891b2", paddingLeft: 10 },
  wsj: { fontSize: 24, lineHeight: 28 },
  ign: { fontWeight: "900", fontSize: 21 },
  atlantic: { fontSize: 26, lineHeight: 30 },
  bbc: { borderLeftWidth: 3, borderLeftColor: "#bb1919", paddingLeft: 10 },
  nasa: { fontSize: 23, lineHeight: 27 },
  anime: { fontStyle: "italic", fontSize: 22, lineHeight: 26 },
  eurogamer: { fontWeight: "900", letterSpacing: -0.4 },
  variety: {
    textAlign: "center",
    fontSize: 23,
    lineHeight: 28,
  },
  science: { fontSize: 21, lineHeight: 26 },
  lobsters: { fontSize: 17 },
  hackernews: { fontSize: 18 },
};

function Audio({ url }: { url: string }) {
  const player = useAudioPlayer(url);
  const status = useAudioPlayerStatus(player);
  return (
    <IconButton3D
      accessibilityLabel={status.playing ? "Pause audio" : "Play audio"}
      icon={status.playing ? Pause : Play}
      onPress={() => {
        if (status.playing) {
          player.pause();
        } else {
          player.play();
        }
      }}
    />
  );
}
function Video({ url }: { url: string }) {
  const player = useVideoPlayer(url);
  return <VideoView player={player} style={styles.video} nativeControls />;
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
  const { theme } = useAppTheme();
  const { user } = useSessionContext();
  const router = useRouter();
  const [sharing, setSharing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [preview, setPreview] = useState<LinkEmbed | null>();
  const { source, title, url, media } = story;
  const name = outlets[source];
  const api = getApiBaseUrl();
  const preferPreview = source === "bbc" || source === "atlantic";
  const needsPreview =
    preferPreview ||
    !story.image ||
    story.summary.length < 100 ||
    failed.length > 0;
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
  const image = (
    preferPreview ? [alternative, story.image] : [story.image, alternative]
  ).find((src) => src && !failed.includes(src));
  const thumbnail = image ? embedImageUrl(api, image) : undefined;
  const summary =
    preview?.description && preview.description.length > story.summary.length
      ? preview.description
      : story.summary;
  const first = ["anime", "nasa", "eurogamer", "ign", "verge"].includes(source);
  const caption = `${title} — ${name}`;
  function visit() {
    onVisit?.();
    void openExternalUrl(url);
  }
  function post() {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    useComposerStore
      .getState()
      .openWithContext({ kind: "world", caption: `${caption}\n${url}` });
  }
  let ratio = 16 / 9;
  if (source === "nasa") {
    ratio = 4 / 3;
  }
  if (source === "variety") {
    ratio = 2.35;
  }
  const photo =
    thumbnail || (needsPreview && preview === undefined) ? (
      <View
        style={{
          aspectRatio: source === "guardian" ? 1.25 : ratio,
          width: source === "guardian" ? 96 : "100%",
          backgroundColor: theme.cardBorder,
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        {thumbnail && image && (
          <Image
            style={StyleSheet.absoluteFill}
            source={{ uri: thumbnail }}
            transition={260}
            contentFit="cover"
            onError={() => setFailed((previous) => [...previous, image])}
          />
        )}
      </View>
    ) : null;
  return (
    <View style={[styles.card, { borderBottomColor: theme.cardBorder }]}>
      <View style={styles.row}>
        <Image
          source={{
            uri: `${api}/world/${logoFiles[source] ?? `${source}.png`}`,
          }}
          style={styles.logo}
          contentFit="contain"
        />
        <Text
          numberOfLines={1}
          style={[styles.name, { color: theme.inputText }]}
        >
          {name}
        </Text>
        <Text style={[styles.meta, { color: theme.dividerText }]}>
          {timeAgo(story.published / 1000, now)}
        </Text>
        <IconButton3D
          icon={saved ? BookmarkCheck : Bookmark}
          accessibilityLabel={saved ? "Remove bookmark" : "Save story"}
          disabled={Boolean(user) && saved === undefined}
          onPress={() => (user ? onSave() : router.push("/(auth)/login"))}
        />
      </View>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open ${title}`}
        onPress={visit}
        style={[
          styles.body,
          source === "science" && styles.science,
          source === "anime" && styles.anime,
        ]}
      >
        {first && photo}
        <View
          style={
            source === "guardian"
              ? { flexDirection: "row", alignItems: "center", gap: 12 }
              : undefined
          }
        >
          <View style={{ gap: 8, flex: source === "guardian" ? 1 : undefined }}>
            {story.points !== undefined && (
              <Text style={styles.points}>▲ {story.points} points</Text>
            )}
            <Text
              style={[
                styles.title,
                headlines[source],
                { color: theme.inputText },
              ]}
            >
              {title}
            </Text>
            {source === "guardian" && story.author ? (
              <Text style={[styles.meta, { color: theme.dividerText }]}>
                {story.author}
              </Text>
            ) : null}
          </View>
          {source === "guardian" && photo}
        </View>
        {summary ? (
          <Text
            numberOfLines={expanded || summary.length <= 240 ? undefined : 6}
            style={[styles.summary, { color: theme.dividerText }]}
          >
            {summary}
          </Text>
        ) : null}
        {(source !== "guardian" && story.author) || story.tags.length ? (
          <Text style={[styles.meta, { color: theme.dividerText }]}>
            {[
              source === "guardian" ? "" : story.author,
              ...story.tags.slice(0, 3),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
        {!first && source !== "guardian" && photo}
      </Pressable>
      {summary.length > 240 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((value) => !value)}
        >
          <Text style={[styles.name, { color: theme.inputText }]}>
            {expanded ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      )}
      {media?.kind === "video" && <Video url={media.url} />}
      {media?.kind === "audio" && <Audio url={media.url} />}
      <View style={styles.row}>
        <Pressable
          style={styles.link}
          onPress={() =>
            story.discussion ? openExternalUrl(story.discussion) : visit()
          }
          accessibilityRole="link"
        >
          {story.discussion ? (
            <MessageCircle size={15} color={theme.dividerText} />
          ) : (
            <ArrowUpRight size={15} color={theme.dividerText} />
          )}
          <Text style={[styles.meta, { color: theme.dividerText }]}>
            {story.discussion ? "Discussion" : "Read article"}
            {story.comments !== undefined && ` · ${story.comments}`}
          </Text>
        </Pressable>
        {story.viewCount !== undefined && (
          <ViewCount label="Publisher views" count={story.viewCount} />
        )}
        <IconButton3D
          icon={Repeat2}
          accessibilityLabel="Post to feed"
          onPress={post}
        />
        <IconButton3D
          icon={Share2}
          accessibilityLabel="Share"
          onPress={() => setSharing(true)}
        />
      </View>
      {sharing && (
        <ArticleShareSheet
          article={{ url, caption, thumbnail }}
          onClose={() => setSharing(false)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  logo: { width: 30, height: 30, borderRadius: 8 },
  name: { flex: 1, fontSize: 14, fontFamily: "SofiaProMed" },
  body: { gap: 10 },
  title: { fontFamily: "SofiaProBold", fontSize: 20, lineHeight: 24 },
  summary: { fontFamily: "SofiaProReg", fontSize: 15, lineHeight: 22 },
  meta: { fontFamily: "SofiaProReg", fontSize: 12 },
  points: { color: "#f58221", fontSize: 13, fontFamily: "SofiaProMed" },
  link: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 8,
  },
  science: {
    backgroundColor: "rgba(20,184,166,0.09)",
    padding: 12,
    borderRadius: 12,
  },
  anime: {
    backgroundColor: "rgba(217,70,239,0.09)",
    padding: 12,
    borderRadius: 12,
  },
  video: { aspectRatio: 16 / 9, width: "100%", borderRadius: 12 },
});
