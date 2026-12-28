import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyCollection,
  collectionEndpoint,
  collectionPath,
  externalPostSchema,
  generatorTitle,
  importStarterPack,
  starterPackPreview,
} from "@asm/protocols/discovery";
import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { BlueskyPostCard } from "@/features/feed/components/bluesky-post-card";
import { useExternalFollowRevision } from "@/features/feed/state/use-external-follow";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import {
  SettingsButton,
  SettingsCard,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

const feedPage = z.object({
  items: z.array(externalPostSchema).max(25),
  cursor: z.string().nullable(),
});

export default function BlueskyFeeds() {
  const { user } = useSessionContext();
  return <ViewerFeeds key={user?.id ?? "guest"} />;
}

function ViewerFeeds() {
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const network = useNetworkSettings({ optimistic: true });
  const { preferences } = network.settings;
  const pins = preferences.blueskyFeeds ?? [];
  const [value, setValue] = useState("");
  const [selected, setSelected] = useState("");
  const active = pins.includes(selected) ? selected : pins[0];
  const [preview, setPreview] = useState<z.infer<typeof starterPackPreview>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const feed = useProtocolPages<ExternalPost, string>(
    `generator:${network.viewer}:${network.scope}:${active ?? ""}`,
    async (cursor, signal) =>
      feedPage.parse(
        await networkRequest(collectionPath(active ?? "", cursor), { signal })
      ),
    Boolean(network.ready && active && network.viewer !== "guest")
  );
  const posts = [
    ...new Map(feed.items.map((post) => [post.id, post])).values(),
  ];
  const foreground = { color: theme.inputText };
  const muted = { color: theme.dividerText };

  async function add() {
    const target = blueskyCollection(value);
    if (!target) {
      setMessage("Paste an AT URI or a bsky.app feed or Starter Pack link.");
      return;
    }
    setMessage("");
    if (target.kind === "feed") {
      if (!pins.includes(target.uri)) {
        if (pins.length >= 10) {
          setMessage("Unpin a feed before adding another.");
          return;
        }
        void network.save({
          ...preferences,
          blueskyFeeds: [...pins, target.uri],
        });
      }
      setSelected(target.uri);
      setValue("");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const pack = starterPackPreview.parse(
        await networkRequest(
          `${collectionEndpoint}?${new URLSearchParams({ pack: target.uri })}`,
          { signal: controller.signal }
        )
      );
      setPreview(pack);
    } catch {
      setMessage(
        "Couldn’t read this Starter Pack. Check the link and try again."
      );
    }
    setBusy(false);
  }

  async function follow() {
    if (!preview) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await importStarterPack(
        preview,
        networkRequest,
        setMessage,
        controller.signal
      );
      setPreview(undefined);
      setValue("");
    } catch {
      setMessage(
        "Import paused. Existing follows are saved. Retry to continue."
      );
    }
    setBusy(false);
    useExternalFollowRevision.getState().changed(network.viewer);
  }
  return (
    <View
      style={{
        backgroundColor: theme.containerBg,
        flex: 1,
        paddingTop: insets.top,
      }}
    >
      <View className="flex-row items-center gap-3 px-4 py-2">
        <IconButton3D
          accessibilityLabel="Back"
          icon={ArrowLeft}
          size={40}
          iconSize={20}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        />
        <Text style={foreground} className="text-lg font-semibold">
          Bluesky feeds
        </Text>
      </View>
      {network.viewer === "guest" ? (
        <Text className="p-4" style={foreground}>
          Sign in to pin feeds and import Starter Packs.
        </Text>
      ) : (
        <FlatList
          data={posts}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          keyExtractor={(post) => post.id}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <SettingsCard style={{ margin: 16, gap: 12, padding: 16 }}>
              <Text style={foreground} className="font-semibold">
                Pin a feed or import a Starter Pack
              </Text>
              <Text style={muted}>
                Use a public feed or Starter Pack link from bsky.app, or paste
                its AT URI. Pins sync across your devices.
              </Text>
              <SettingsInput
                hideLabel
                label="Bluesky link or AT URI"
                editable={!busy}
                maxLength={2300}
                placeholder="at://… or https://bsky.app/…"
                value={value}
                onChangeText={(input) => {
                  setValue(input);
                  setPreview(undefined);
                  setMessage("");
                }}
              />
              <SettingsButton
                disabled={
                  !value.trim() || !network.ready || network.isSaving || busy
                }
                onPress={() => add()}
                label={
                  blueskyCollection(value)?.kind === "feed"
                    ? "Pin feed"
                    : "Preview Starter Pack"
                }
              />
              {preview ? (
                <View className="gap-2">
                  <Text style={foreground}>
                    {preview.name} · {preview.members.length} new accounts
                  </Text>
                  <Text style={muted}>
                    {preview.members
                      .map((member) => `@${member.handle}`)
                      .join(", ")}
                  </Text>
                  <Text style={muted}>
                    Follows only in ASM. Your account can follow up to 100
                    external accounts.
                  </Text>
                  <SettingsButton
                    label="Follow in ASM"
                    disabled={busy || !preview.members.length}
                    onPress={() => follow()}
                  />
                </View>
              ) : null}
              {message ? (
                <Text accessibilityLiveRegion="polite" style={foreground}>
                  {message}
                </Text>
              ) : null}
              {pins.map((uri) => (
                <View key={uri} className="flex-row items-center gap-2">
                  <View className="min-w-0 flex-1">
                    <SettingsButton
                      tone={active === uri ? "primary" : "gray"}
                      selected={active === uri}
                      label={generatorTitle(uri)}
                      onPress={() => setSelected(uri)}
                    />
                  </View>
                  <SettingsButton
                    size="sm"
                    tone="gray"
                    label="Unpin"
                    disabled={network.isSaving}
                    onPress={() =>
                      network.save({
                        ...preferences,
                        blueskyFeeds: pins.filter((pin) => pin !== uri),
                      })
                    }
                  />
                </View>
              ))}
            </SettingsCard>
          }
          renderItem={({ item }) => <BlueskyPostCard post={item} />}
          ListFooterComponent={
            active ? (
              <View className="gap-3 p-4">
                {feed.error ? (
                  <>
                    <Text style={foreground}>
                      Couldn’t load this feed. Only public feeds are supported.
                    </Text>
                    <SettingsButton
                      tone="gray"
                      label="Retry"
                      onPress={() =>
                        feed.hasMore ? feed.fetchNext() : feed.refresh()
                      }
                    />
                  </>
                ) : null}
                {!feed.error && !posts.length ? (
                  <Text style={muted}>
                    {feed.loading
                      ? "Loading feed…"
                      : "No visible posts on this page."}
                  </Text>
                ) : null}
                {feed.hasMore && !feed.error ? (
                  <SettingsButton
                    tone="gray"
                    label="Load more"
                    loading={feed.loadingMore}
                    onPress={() => feed.fetchNext()}
                  />
                ) : null}
              </View>
            ) : undefined
          }
        />
      )}
    </View>
  );
}
