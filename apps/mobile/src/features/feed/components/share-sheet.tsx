import FontAwesome6 from "@expo/vector-icons/FontAwesome6";
// Post sharing mirrors web's Social, Link, QR and Messages tabs.
import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as Linking from "expo-linking";
import {
  Asset,
  getPermissionsAsync,
  requestPermissionsAsync,
} from "expo-media-library";
import { useRouter } from "expo-router";
import {
  Ellipsis,
  Link2,
  Mail,
  MessagesSquare,
  QrCode,
  Share2,
} from "lucide-react-native";
import { useEffect, useRef, useMemo, useState } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { DialogPanel } from "@/components/surface/dialog-panel";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_GRADIENT,
  orangeSurfaceShadows,
  btnGray,
} from "@/components/surface/recipes";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { ShareDestinations } from "@/features/messages/components/share-destinations";
import {
  externalShareUrl,
  profileShareUrl,
} from "@/features/network/lib/network-paths";
import { chipRaised } from "@/features/search/components/spotlight-recipes";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { imageCachePolicy } from "@/lib/cache/image-cache";
import { logWarn } from "@/lib/lifecycle/telemetry";
import { PROD_API_URL } from "@/lib/network/api-base";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  fetchShareStats,
  submitShare,
  submitShareClick,
} from "../lib/feed-api";
import type { ShareStats } from "../lib/feed-api";
import type { FeedPost } from "../lib/feed-types";
import { decodeBase64ToBytes } from "../lib/qr-download";
import { socialShareTargets } from "../lib/share-targets";
import { shareThumbnail } from "../lib/share-thumbnail";

const shareBrands: Record<string, [string, string]> = {
  twitter: ["x-twitter", ""],
  facebook: ["facebook", "#1877F2"],
  linkedin: ["linkedin", "#0A78BE"],
  instagram: ["instagram", "#E44075"],
  pinterest: ["pinterest", "#E60023"],
  reddit: ["reddit", "#FF5700"],
  whatsapp: ["whatsapp", "#18B560"],
  discord: ["discord", "#6875FC"],
};
const icons = {
  social: Share2,
  link: Link2,
  qr: QrCode,
  messages: MessagesSquare,
};
export function getSharePostUrl(post: FeedPost): string {
  if (post.external) {
    return externalShareUrl(post.external.id);
  }
  const shortId = post.id.length > 8 ? post.id.slice(0, 8) : post.id;
  const path = post.community?.slug
    ? `/a/${post.community.slug}/posts/${shortId}`
    : `/posts/${shortId}`;
  return `${PROD_API_URL}${path}`;
}

interface ShareSheetProps {
  // Web's dialogTitle / dialogDescription / shareUrl overrides; gusts share
  // "Share Gust" and /gusts?id=<full id> instead of the post path.
  description?: string;
  onClose: () => void;
  post: FeedPost | null;
  shareUrl?: (post: FeedPost) => string;
  // Caller-passed thumbnail for the social tab header, like web's thumbnail
  // prop. Falls back to the post's first visual attachment.
  thumbnail?: string | null;
  title?: string;
}

export function ShareSheet(props: ShareSheetProps) {
  return props.post ? (
    <ShareDialog key={props.post.id} {...props} post={props.post} />
  ) : null;
}

interface SharedProfile {
  username: string;
  actor?: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
}

export function ProfileShareSheet({
  profile,
  onClose,
}: {
  profile: SharedProfile;
  onClose: () => void;
}) {
  return (
    <ShareDialog
      key={profile.actor ?? profile.username}
      title="Share Profile"
      description="Share this profile with your network"
      profile={profile}
      onClose={onClose}
      post={null}
    />
  );
}

interface SharedArticle {
  url: string;
  caption: string;
  thumbnail?: string;
}
export function ArticleShareSheet({
  article,
  onClose,
}: {
  article: SharedArticle;
  onClose: () => void;
}) {
  return (
    <ShareDialog
      article={article}
      post={null}
      title="Share story"
      description={article.caption}
      thumbnail={article.thumbnail}
      onClose={onClose}
    />
  );
}

function ShareDialog({
  article,
  description = "Share this post with your network",
  onClose,
  post,
  profile,
  shareUrl = getSharePostUrl,
  thumbnail,
  title = "Share Post",
}: ShareSheetProps &
  (
    | { post: FeedPost; profile?: never; article?: never }
    | { post: null; profile: SharedProfile; article?: never }
    | { post: null; profile?: never; article: SharedArticle }
  )) {
  const { theme, isDark } = useAppTheme();
  const tile = chipRaised(isDark);
  const gray = btnGray(isDark).resting;
  const { user } = useSessionContext();
  const router = useRouter();
  const postTab = user ? "messages" : "social";
  const [pending, setPending] = useState(false);
  const attempts = useMemo(() => new Map<string, string>(), []);
  const [tab, setTab] = useState<"social" | "link" | "qr" | "messages">(
    profile ? "link" : postTab
  );
  const [stats, setStats] = useState<ShareStats[]>([]);
  const [copied, setCopied] = useState(false);
  const [qrSaved, setQrSaved] = useState(false);
  const apiBase = getApiBaseUrl();
  function shareDetails() {
    if (article) {
      return article;
    }
    if (profile) {
      return {
        url: profileShareUrl(
          profile.actor
            ? { actor: profile.actor }
            : { username: profile.username },
          PROD_API_URL
        ),
        caption: `${profile.displayName || profile.username} (@${profile.username}) on asocialmedia`,
      };
    }
    return {
      url: shareUrl(post),
      caption: post.content?.slice(0, 160) || "Post on asocialmedia",
    };
  }
  const { url, caption } = shareDetails();
  const messagePreview =
    post && !post.moderated
      ? post.content?.trim() ||
        (post.external ? "External post" : "Shared post")
      : "Shared post";
  const headerThumbnail = shareThumbnail(apiBase, post, thumbnail);
  const qrSvgRef = useRef<{
    toDataURL: (callback: (base64: string) => void) => void;
  } | null>(null);
  const statsId = post && !post.external ? post.id : null;
  useEffect(() => {
    let active = true;
    if (!statsId) {
      return;
    }
    void (async () => {
      try {
        const rows = await fetchShareStats(statsId, {
          apiBase: getApiBaseUrl(),
          cookie: await authClient.getCookie(),
        });
        if (active) {
          setStats(rows);
        }
      } catch {
        // Decorative statistics must not block sharing.
      }
    })();
    return () => {
      active = false;
    };
  }, [statsId]);
  const recordShare = async (platform: string) => {
    if (!post || post.external) {
      return;
    }
    try {
      await submitShare(post.id, platform, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
    } catch (error) {
      logWarn("feed.share_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const recordClick = async (platform: string) => {
    if (!post || post.external) {
      return;
    }
    try {
      await submitShareClick(post.id, platform, {
        apiBase: getApiBaseUrl(),
        cookie: await authClient.getCookie(),
      });
    } catch (error) {
      logWarn("feed.share_click_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const copy = async () => {
    await Clipboard.setStringAsync(url);
    setCopied(true);
    await recordShare("link");
  };
  const share = async () => {
    try {
      const result = await Share.share({ message: url, url });
      if (result.action === Share.sharedAction) {
        await recordShare("system");
      }
    } catch {
      toast({ description: "Try copying the link.", title: "Couldn't share" });
    }
  };
  const downloadQrCode = async () => {
    const node = qrSvgRef.current;
    if (!node) {
      toast({
        description: "The QR code is not ready yet, try again?",
        title: "Download Failed",
        variant: "destructive",
      });
      return;
    }
    const current = await getPermissionsAsync(true);
    const permission =
      !current.granted && current.canAskAgain
        ? await requestPermissionsAsync(true)
        : current;
    if (!permission.granted) {
      toast({
        description: "Allow photo access to save the QR code.",
        title: "Permission needed",
      });
      return;
    }
    let base64 = "";
    try {
      // oxlint-disable-next-line promise/avoid-new -- react-native-svg only exposes toDataURL through a callback
      base64 = await new Promise<string>((resolve) => {
        node.toDataURL(resolve);
      });
    } catch (error) {
      logWarn("feed.qr_download_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      toast({
        description: "Couldn't save the QR code, try again?",
        title: "Download Failed",
        variant: "destructive",
      });
      return;
    }
    try {
      const directory = new Directory(Paths.cache, "qr-codes");
      directory.create({ idempotent: true, intermediates: true });
      const file = new File(
        directory,
        `qr-code-${encodeURIComponent(post?.id ?? profile?.actor ?? profile?.username ?? "profile")}.png`
      );
      const writer = file.writableStream().getWriter();
      await writer.write(decodeBase64ToBytes(base64));
      await writer.close();
      await Asset.create(file.uri);
    } catch (error) {
      logWarn("feed.qr_download_failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
      toast({
        description: "Couldn't save the QR code, try again?",
        title: "Download Failed",
        variant: "destructive",
      });
      return;
    }
    setQrSaved(true);
    await recordShare("qr");
    toast({
      description: "QR code saved to your device",
      title: "QR Code Downloaded",
    });
  };
  const shareToPlatform = async (target: {
    copyFirst?: boolean;
    platform: string;
    url: string;
  }) => {
    try {
      await recordShare(target.platform);
      // Web's Instagram option copies the link, then opens instagram.com.
      if (target.copyFirst) {
        await Clipboard.setStringAsync(url);
        setCopied(true);
      }
      await Linking.openURL(target.url);
      await recordClick(target.platform);
    } catch {
      toast({
        description: "Try copying the link.",
        title: "Couldn't open sharing",
      });
    }
  };
  const totalShares = stats.reduce((sum, row) => sum + row.shares, 0);
  return (
    <DialogPanel
      busy={pending}
      title={title}
      description={description}
      onClose={onClose}
    >
      {profile ? (
        <View className="mb-4 flex-row items-center gap-3">
          <UserAvatar
            size={48}
            url={profile.avatarUrl}
            seed={profile.username}
          />
          <View className="min-w-0 flex-1">
            <Text
              numberOfLines={1}
              style={{
                color: theme.inputText,
                fontFamily: "SofiaProBold",
                fontSize: 16,
              }}
            >
              {profile.displayName || profile.username}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color: theme.dividerText,
                fontFamily: "SofiaProReg",
                fontSize: 13,
              }}
            >
              @{profile.username}
            </Text>
          </View>
        </View>
      ) : null}
      <View
        accessibilityRole="tablist"
        style={[
          styles.tabs,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            boxShadow: gray.shadows,
          },
        ]}
      >
        {(["social", "link", "qr", "messages"] as const)
          .filter((value) => post || article || value !== "messages")
          .map((value) => {
            const Glyph = icons[value];
            return (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === value }}
                key={value}
                disabled={pending}
                onPress={() => {
                  setTab(value);
                }}
                style={{ flex: 1 }}
              >
                <Gradient3D
                  colors={tab === value ? ORANGE_GRADIENT : gray.colors}
                  shadows={
                    tab === value ? orangeSurfaceShadows(isDark) : gray.shadows
                  }
                  radius={12}
                  style={styles.tab}
                >
                  <Glyph
                    size={18}
                    color={tab === value ? "#fff" : theme.inputText}
                  />
                  <Text
                    style={{
                      color: tab === value ? "#fff" : theme.inputText,
                      fontFamily: "SofiaProMed",
                      fontSize: 11,
                    }}
                  >
                    {value === "qr"
                      ? "QR code"
                      : value[0].toUpperCase() + value.slice(1)}
                  </Text>
                </Gradient3D>
              </Pressable>
            );
          })}
      </View>
      {tab === "link" ? (
        <View style={styles.body}>
          <SettingsInput
            label={profile ? "Profile link" : "Post link"}
            value={url}
            editable={false}
          />
          <View style={styles.actions}>
            <SettingsButton
              label={copied ? "Copied!" : "Copy link"}
              onPress={() => {
                void copy();
              }}
            />
            <SettingsButton
              label="More apps…"
              tone="gray"
              onPress={() => {
                void share();
              }}
            />
          </View>
        </View>
      ) : null}
      {tab === "social" ? (
        <View style={styles.targetsWrap}>
          {headerThumbnail ? (
            <View style={styles.thumbWrap}>
              <Image
                accessibilityLabel="Post thumbnail"
                contentFit="cover"
                cachePolicy={imageCachePolicy(headerThumbnail)}
                source={{ uri: headerThumbnail }}
                style={styles.thumbnail}
              />
            </View>
          ) : null}
          <View style={styles.targets}>
            {socialShareTargets(url, caption, {
              description: profile?.bio || caption,
              mediaUrl: headerThumbnail,
            }).map((target) => {
              const brand = shareBrands[target.platform];
              const stat = stats.find(
                (row) => row.platform === target.platform
              );
              return (
                <View key={target.platform} style={styles.targetCell}>
                  <Pressable
                    accessibilityLabel={target.label}
                    accessibilityRole="button"
                    onPress={() => {
                      void shareToPlatform(target);
                    }}
                    style={({ pressed }) => ({
                      width: "100%",
                      transform: [{ scale: pressed ? 0.95 : 1 }],
                    })}
                  >
                    <Gradient3D
                      colors={tile.colors}
                      radius={16}
                      shadows={tile.shadows}
                      style={{
                        minHeight: 74,
                        borderWidth: 1,
                        borderColor: tile.border,
                        justifyContent: "center",
                        alignItems: "center",
                        gap: 6,
                        paddingVertical: 9,
                      }}
                    >
                      {brand ? (
                        <FontAwesome6
                          brand
                          name={brand[0]}
                          color={brand[1] || theme.inputText}
                          size={24}
                        />
                      ) : (
                        <Mail size={24} color="#E45142" />
                      )}
                      <Text
                        style={{
                          fontFamily: "SofiaProMed",
                          fontSize: 13,
                          color: theme.inputText,
                        }}
                      >
                        {target.label}
                      </Text>
                    </Gradient3D>
                  </Pressable>
                  {stat && (stat.shares > 0 || stat.clicks > 0) ? (
                    <Text
                      style={[styles.statLine, { color: theme.dividerText }]}
                    >
                      {stat.shares > 0 ? `${stat.shares} shares` : null}
                      {stat.shares > 0 && stat.clicks > 0 ? " · " : null}
                      {stat.clicks > 0 ? `${stat.clicks} clicks` : null}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
          <SettingsButton
            block
            leadingIcon={Ellipsis}
            radius={15}
            label="More apps…"
            onPress={() => {
              void share();
            }}
          />
        </View>
      ) : null}
      {tab === "qr" ? (
        <View style={styles.qr}>
          <View style={styles.qrCode}>
            <QRCode
              value={url}
              size={210}
              backgroundColor="white"
              color="black"
              getRef={(node) => {
                qrSvgRef.current = node;
              }}
            />
          </View>
          <Text style={[styles.hint, { color: theme.dividerText }]}>
            {profile ? "Scan to open this profile" : "Scan to open this post"}
          </Text>
          <View style={styles.actions}>
            <SettingsButton
              label={qrSaved ? "Saved!" : "Download QR code"}
              onPress={() => {
                void downloadQrCode();
              }}
            />
            <SettingsButton
              label="Copy link"
              tone="gray"
              onPress={() => {
                void copy();
              }}
            />
          </View>
          {(() => {
            const qrStat = stats.find((row) => row.platform === "qr");
            return qrStat && qrStat.shares > 0 ? (
              <Text style={[styles.hint, { color: theme.dividerText }]}>
                {qrStat.shares} QR code download{qrStat.shares === 1 ? "" : "s"}
              </Text>
            ) : null;
          })()}
        </View>
      ) : null}
      {(post || article) && tab === "messages" ? (
        <View style={styles.body}>
          {user ? (
            <ShareDestinations
              pending={pending}
              setPending={setPending}
              attempts={attempts}
              author={
                !post || post.moderated
                  ? undefined
                  : {
                      name:
                        post.external?.author.displayName ||
                        post.user?.displayName ||
                        post.user?.username ||
                        "Anonymous",
                      handle:
                        post.external?.author.handle ||
                        post.user?.username ||
                        "",
                      avatarUrl:
                        post.external?.author.avatarUrl ?? post.user?.avatarUrl,
                      network: post.external
                        ? (
                            {
                              mastodon: "Mastodon",
                              bluesky: "Bluesky",
                            } as const
                          )[post.external.source]
                        : "ASM",
                    }
              }
              preview={article?.caption ?? messagePreview}
              thumbnail={headerThumbnail}
              key={user.id}
              postId={post?.external ? undefined : post?.id}
              url={url}
              close={onClose}
            />
          ) : null}
          {user ? null : (
            <>
              <Text
                style={{
                  color: theme.dividerText,
                  fontFamily: "SofiaProReg",
                  fontSize: 14,
                }}
              >
                Sign in to share this post in Messages.
              </Text>
              <SettingsButton
                label="Log in"
                onPress={() => {
                  onClose();
                  router.push("/(auth)/login");
                }}
              />
            </>
          )}
        </View>
      ) : null}
      {totalShares > 0 ? (
        <Text
          style={[styles.hint, { color: theme.dividerText, marginTop: 18 }]}
        >
          {totalShares} {totalShares === 1 ? "share" : "shares"}
        </Text>
      ) : null}
    </DialogPanel>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
  body: { gap: 12 },
  hint: { fontFamily: "SofiaProReg", fontSize: 12, textAlign: "center" },
  qr: { alignItems: "center", gap: 14 },
  qrCode: { backgroundColor: "white", borderRadius: 16, padding: 16 },
  statLine: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
    marginTop: 4,
    textAlign: "center",
  },
  tab: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 55,
    gap: 4,
    paddingVertical: 8,
  },
  tabs: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 18,
    borderRadius: 16,
    borderWidth: 1,
    padding: 5,
  },
  targetCell: { alignItems: "center", width: "31%" },
  targets: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  targetsWrap: { gap: 16 },
  thumbWrap: {
    borderRadius: 12,
    height: 104,
    overflow: "hidden",
  },
  thumbnail: { height: "100%", width: "100%" },
});
