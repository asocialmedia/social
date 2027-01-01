import type { ExternalPost } from "@asm/protocols/contracts";
import {
  blueskyCollection,
  collectionEndpoint,
  collectionPath,
  externalPostSchema,
  generatorDetails,
  togglePackMember,
  importStarterPack,
  starterPackPreview,
} from "@asm/protocols/discovery";
import { useRouter } from "expo-router";
import {
  ArrowLeft,
  Check,
  Eye,
  Layers,
  Link2,
  Pin,
  PinOff,
  Plus,
  UsersRound,
  X,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { FlatList, Text, View, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { IconButton3D } from "@/components/surface/icon-button-3d";
import { Checkbox3D } from "@/components/surface/radio-3d";
import { useSessionContext } from "@/features/auth/state/session";
import { BlueskyPostCard } from "@/features/feed/components/bluesky-post-card";
import { NetworkTile } from "@/features/feed/components/network-tile";
import { beginExternalRead } from "@/features/feed/lib/external-action-order";
import { useExternalFollowRevision } from "@/features/feed/state/use-external-follow";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import {
  SettingsButton,
  SettingsCard,
  SettingsWell,
  SettingsSubcard,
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
  const [sample, setSample] = useState("");
  const active = sample || (pins.includes(selected) ? selected : pins[0]);
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<"feed" | "pack">("feed");
  const [members, setMembers] = useState(new Set<string>());
  const [expanded, setExpanded] = useState(false);
  const editing = !pins.length || adding;
  const target = blueskyCollection(value);
  const isPack = mode === "pack";
  let help = isPack
    ? "Review the accounts before following them in ASM."
    : "Paste a bsky.app link or AT URI to preview posts before pinning.";
  if (value.trim() && !target) {
    help = "Paste a bsky.app feed or Starter Pack link, or an AT URI.";
  }
  const [preview, setPreview] = useState<z.infer<typeof starterPackPreview>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const feed = useProtocolPages<ExternalPost, string>(
    `generator:${network.viewer}:${network.scope}:${active ?? ""}`,
    async (cursor, signal) => {
      const noteRead = beginExternalRead();
      const page = feedPage.parse(
        await networkRequest(collectionPath(active ?? "", cursor), { signal })
      );
      for (const item of page.items) {
        noteRead(item);
      }
      return page;
    },
    Boolean(network.ready && active && network.viewer !== "guest")
  );
  const posts = [
    ...new Map(feed.items.map((post) => [post.id, post])).values(),
  ];
  const foreground = { color: theme.inputText };
  const muted = { color: theme.dividerText };

  function changeValue(input: string) {
    setValue(input);
    setPreview(undefined);
    setMessage("");
    setExpanded(false);
    setSample("");
    const kind = blueskyCollection(input)?.kind;
    if (kind) {
      setMode(kind);
    }
  }
  function select(uri: string) {
    setSelected(uri);
    setAdding(false);
    changeValue("");
  }
  async function pin(uri: string) {
    if (pins.includes(uri)) {
      select(uri);
      return;
    }
    if (pins.length >= 10) {
      setMessage("Unpin a feed before adding another.");
      return;
    }
    if (await network.save({ ...preferences, blueskyFeeds: [...pins, uri] })) {
      select(uri);
    }
  }
  async function add() {
    if (!target || busy) {
      return;
    }
    setMessage("");
    if (target.kind === "feed") {
      if (pins.includes(target.uri)) {
        select(target.uri);
        return;
      }
      setSample(target.uri);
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
      setMembers(new Set(pack.members.map((member) => member.id)));
    } catch {
      setMessage(
        "Couldn’t read this Starter Pack. Check the link and try again."
      );
    }
    setBusy(false);
  }

  async function follow() {
    if (!preview || !members.size || busy) {
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      const remaining = await importStarterPack(
        {
          ...preview,
          members: preview.members.filter((member) => members.has(member.id)),
        },
        networkRequest,
        setMessage,
        controller.signal
      );
      setPreview(remaining);
      if (remaining) {
        setMembers(new Set(remaining.members.map((member) => member.id)));
      } else {
        setValue("");
        setExpanded(false);
      }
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
            <SettingsCard style={{ margin: 16, gap: 16, padding: 16 }}>
              <View className="flex-row items-center gap-3">
                <NetworkTile />
                <View className="flex-1 gap-0.5">
                  <Text
                    style={{
                      ...foreground,
                      fontFamily: "SofiaProBold",
                      fontSize: 16,
                    }}
                  >
                    My feeds
                  </Text>
                  <Text style={muted} className="text-xs">
                    {pins.length} of 10 pinned · Synced across devices
                  </Text>
                </View>
                {pins.length ? (
                  <SettingsButton
                    size="sm"
                    tone="surface"
                    leadingIcon={editing ? X : Plus}
                    label={editing ? "Close" : "Add"}
                    disabled={busy || network.isSaving}
                    onPress={() => {
                      setAdding(!editing);
                      changeValue("");
                    }}
                  />
                ) : null}
              </View>
              {editing ? (
                <View className="gap-3">
                  <SettingsWell
                    style={{ flexDirection: "row", padding: 5, gap: 6 }}
                  >
                    {(["feed", "pack"] as const).map((kind) => (
                      <View className="flex-1" key={kind}>
                        <SettingsButton
                          block
                          radius={10}
                          size="sm"
                          tone={mode === kind ? "bluesky" : "surface"}
                          disabled={busy || network.isSaving}
                          selected={mode === kind}
                          label={
                            kind === "feed" ? "Custom feed" : "Starter Pack"
                          }
                          onPress={() => {
                            if (mode !== kind) {
                              setMode(kind);
                              changeValue("");
                            }
                          }}
                        />
                      </View>
                    ))}
                  </SettingsWell>
                  <SettingsInput
                    label={isPack ? "Starter Pack link" : "Public feed link"}
                    leadingIcon={Link2}
                    keyboardType="url"
                    editable={!busy && !network.isSaving}
                    maxLength={2300}
                    placeholder={
                      isPack
                        ? "https://bsky.app/starter-pack/…"
                        : "https://bsky.app/profile/…/feed/…"
                    }
                    value={value}
                    onChangeText={changeValue}
                  />
                  <Text style={muted} className="text-xs">
                    {help}
                  </Text>
                  {!preview && !sample ? (
                    <SettingsButton
                      leadingIcon={Eye}
                      tone="bluesky"
                      block
                      label="Preview"
                      loading={busy}
                      disabled={!target || !network.ready || network.isSaving}
                      onPress={() => {
                        void add();
                      }}
                    />
                  ) : null}
                  {preview ? (
                    <SettingsWell style={{ padding: 12, gap: 10 }}>
                      <View className="flex-row items-center gap-2">
                        <View className="flex-1 gap-1">
                          <Text
                            style={{
                              ...foreground,
                              fontFamily: "SofiaProBold",
                            }}
                          >
                            {preview.name}
                          </Text>
                          <Text className="text-xs" style={muted}>
                            {members.size} of {preview.members.length} new
                            accounts selected
                          </Text>
                        </View>
                        {preview.members.length ? (
                          <SettingsButton
                            tone="surface"
                            size="sm"
                            disabled={busy}
                            onPress={() =>
                              setMembers(
                                members.size
                                  ? new Set()
                                  : new Set(
                                      preview.members.map((member) => member.id)
                                    )
                              )
                            }
                            label={members.size ? "Clear" : "Select all"}
                          />
                        ) : null}
                      </View>
                      {preview.members
                        .slice(0, expanded ? undefined : 6)
                        .map((member) => (
                          <Pressable
                            key={member.id}
                            accessibilityRole="checkbox"
                            accessibilityState={{
                              checked: members.has(member.id),
                              disabled: busy,
                            }}
                            disabled={busy}
                            onPress={() =>
                              setMembers((current) =>
                                togglePackMember(current, member.id)
                              )
                            }
                          >
                            <SettingsSubcard
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 10,
                                padding: 12,
                              }}
                            >
                              <Checkbox3D checked={members.has(member.id)} />
                              <Text
                                style={foreground}
                                numberOfLines={1}
                                className="flex-1"
                              >
                                @{member.handle}
                              </Text>
                            </SettingsSubcard>
                          </Pressable>
                        ))}
                      {preview.members.length > 6 ? (
                        <SettingsButton
                          tone="surface"
                          size="sm"
                          label={
                            expanded
                              ? "Show fewer"
                              : `Show all ${preview.members.length} accounts`
                          }
                          onPress={() => setExpanded(!expanded)}
                        />
                      ) : null}
                      <Text className="text-xs" style={muted}>
                        Only in ASM · 100 external follows per account
                      </Text>
                      <SettingsButton
                        leadingIcon={UsersRound}
                        block
                        label="Follow in ASM"
                        loading={busy}
                        disabled={!members.size}
                        onPress={() => {
                          void follow();
                        }}
                      />
                    </SettingsWell>
                  ) : null}
                  {sample ? (
                    <SettingsWell
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        padding: 12,
                      }}
                    >
                      <View className="flex-1">
                        <Text
                          style={{ ...foreground, fontFamily: "SofiaProBold" }}
                          numberOfLines={1}
                        >
                          {generatorDetails(sample).title}
                        </Text>
                        <Text
                          className="text-xs"
                          style={muted}
                          numberOfLines={1}
                        >
                          {generatorDetails(sample).creator}
                        </Text>
                      </View>
                      <SettingsButton
                        leadingIcon={Pin}
                        size="sm"
                        disabled={network.isSaving || !feed.data}
                        onPress={() => pin(sample)}
                        label="Pin feed"
                      />
                    </SettingsWell>
                  ) : null}
                </View>
              ) : null}
              {message ? (
                <Text accessibilityLiveRegion="polite" style={foreground}>
                  {message}
                </Text>
              ) : null}
              {network.error ? (
                <Text style={foreground}>
                  Couldn’t sync your feeds. Try again.
                </Text>
              ) : null}
              {pins.length ? (
                <View className="gap-2">
                  <View className="flex-row items-center gap-1.5">
                    <Pin size={14} color={theme.dividerText} />
                    <Text className="text-xs" style={muted}>
                      Pinned feeds
                    </Text>
                  </View>
                  {pins.map((uri) => {
                    const current = uri === active;
                    const { title, creator } = generatorDetails(uri);
                    const Row = current ? SettingsWell : SettingsSubcard;
                    return (
                      <Row
                        key={uri}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          padding: 10,
                          gap: 12,
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ selected: current }}
                          disabled={busy || network.isSaving}
                          className="flex-1 flex-row items-center gap-3"
                          onPress={() => select(uri)}
                        >
                          {current ? (
                            <NetworkTile />
                          ) : (
                            <SettingsWell
                              style={{
                                alignItems: "center",
                                justifyContent: "center",
                                width: 36,
                                height: 36,
                              }}
                            >
                              <Layers size={16} color={theme.dividerText} />
                            </SettingsWell>
                          )}
                          <View className="flex-1">
                            <Text
                              numberOfLines={1}
                              style={{
                                ...foreground,
                                fontFamily: "SofiaProBold",
                              }}
                            >
                              {title}
                            </Text>
                            <Text
                              numberOfLines={1}
                              className="text-xs"
                              style={muted}
                            >
                              {creator}
                            </Text>
                          </View>
                          {current ? <Check size={16} color="#159dff" /> : null}
                        </Pressable>
                        <IconButton3D
                          icon={PinOff}
                          accessibilityLabel={`Unpin ${title} by ${creator}`}
                          disabled={network.isSaving || busy}
                          onPress={() => {
                            void network.save({
                              ...preferences,
                              blueskyFeeds: pins.filter(
                                (entry) => entry !== uri
                              ),
                            });
                          }}
                        />
                      </Row>
                    );
                  })}
                </View>
              ) : null}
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
