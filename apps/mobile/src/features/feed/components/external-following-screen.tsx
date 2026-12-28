import { useRouter, useLocalSearchParams } from "expo-router";
// oxlint-disable react/todo -- Async mutations release their guard after success and failure.
import { ArrowLeft, Info, Search } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { Spinner3D } from "@/components/feedback/spinner-3d";
import { toast } from "@/components/feedback/toast";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import { orangeSurfaceShadows } from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { chip3d } from "@/features/network/components/network-panels/panel-ui";
import {
  networkRequest,
  NetworkRequestError,
} from "@/features/network/lib/network-api";
import { useSearchStore } from "@/features/search/state/search-store";
import {
  SettingsButton,
  SettingsCard,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { useBlueskyProfile } from "../state/use-bluesky-profile";
import { useExternalFollowRevision } from "../state/use-external-follow";
import { FeedErrorState } from "./feed-error-state";
import { ExternalSourceIcon } from "./mastodon-icon";

function FollowRowSeparator() {
  const { theme } = useAppTheme();
  return (
    <View
      style={{
        backgroundColor: theme.cardBorder,
        height: 1,
        opacity: 0.55,
      }}
    />
  );
}

function ExternalFollowAvatar({ author }: { author: Author }) {
  const profile = useBlueskyProfile(author.did, author.status === "active");
  return (
    <UserAvatar
      seed={author.did}
      size={44}
      url={profile.data?.avatarUrl ?? null}
      userId={author.did}
      username={author.handle}
    />
  );
}

const schema = z.object({
  authors: z
    .array(
      z.object({
        did: z.string(),
        displayName: z.string(),
        handle: z.string(),
        status: z.string(),
      })
    )
    .max(100),
});
type Author = z.infer<typeof schema>["authors"][number];

export function ExternalFollowingScreen() {
  const { user } = useSessionContext();
  const params = useLocalSearchParams<{ source?: string }>();
  const source = params.source === "mastodon" ? "mastodon" : "bluesky";
  return (
    <ExternalFollowingContent
      source={source}
      key={JSON.stringify([user?.id, source])}
    />
  );
}

function ExternalFollowingContent({
  source,
}: {
  source: "mastodon" | "bluesky";
}) {
  const provider = source === "mastodon" ? "Mastodon" : "Bluesky";
  const { user } = useSessionContext();
  const router = useRouter();
  const { theme, isDark } = useAppTheme();
  const chip = chip3d(isDark);
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const revision = useExternalFollowRevision(
    (state) => state.revisions[user?.id ?? "guest"] ?? 0
  );
  const [authors, setAuthors] = useState<Author[]>([]);
  const [status, setStatus] = useState<
    "loading" | "success" | "error" | "signed-out"
  >("loading");
  const [removing, setRemoving] = useState<string | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!user) {
        return;
      }
      try {
        const next = schema.parse(
          await networkRequest(`/api/protocols/${source}/follows`, { signal })
        );
        if (!signal.aborted) {
          setAuthors(next.authors);
          setStatus("success");
        }
      } catch (error) {
        if (!signal.aborted) {
          setStatus(
            error instanceof NetworkRequestError && error.status === 401
              ? "signed-out"
              : "error"
          );
        }
      }
    },
    [user, source]
  );
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        void load(controller.signal);
      }
    });
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Refresh after changing a follow from a profile.
  }, [load, revision]);
  const remove = async (did: string) => {
    if (!user || removing) {
      return;
    }
    setRemoving(did);
    try {
      await networkRequest(`/api/protocols/${source}/follows`, {
        body: JSON.stringify({ active: false, actor: did }),
        method: "POST",
      });
      setAuthors((current) => current.filter((author) => author.did !== did));
      useExternalFollowRevision.getState().changed(user.id);
    } catch {
      toast({
        title: "Couldn't unfollow. Please try again.",
        variant: "destructive",
      });
    } finally {
      setRemoving(null);
    }
  };
  const query = search.trim().toLowerCase();
  let emptyMessage = query
    ? "No accounts match your search."
    : `Visit a ${provider} profile in ASM and choose Follow.`;
  if (status === "loading") {
    emptyMessage = "Loading followed accounts…";
  }
  const matches = authors.filter((author) =>
    `${author.displayName} @${author.handle}`.toLowerCase().includes(query)
  );
  let emptyState = (
    <Text
      className="p-6 text-center"
      style={{
        color: theme.dividerText,
        fontFamily: "SofiaProReg",
        fontSize: 14,
      }}
    >
      {emptyMessage}
    </Text>
  );
  if (status === "error") {
    emptyState = (
      <FeedErrorState
        message="Couldn't load followed accounts."
        onRetry={() => {
          setStatus("loading");
          void load(AbortSignal.timeout(15_000));
        }}
      />
    );
  } else if (status === "loading") {
    emptyState = (
      <View className="items-center p-8">
        <Spinner3D accessibilityLabel={emptyMessage} size={28} />
      </View>
    );
  }
  return (
    <View
      style={{
        backgroundColor: theme.containerBg,
        flex: 1,
        paddingTop: insets.top,
      }}
    >
      <View className="gap-2 px-4 py-2">
        <View className="flex-row items-center justify-between gap-2">
          <IconButton3D
            accessibilityLabel="Back"
            icon={ArrowLeft}
            size={40}
            iconSize={20}
            onPress={() =>
              router.canGoBack()
                ? router.back()
                : router.replace("/settings?tab=account")
            }
          />
          <View className="flex-1 flex-row items-center justify-center gap-2">
            <ExternalSourceIcon source={source} size={20} />
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontFamily: "SofiaProBold",
                fontSize: 20,
                color: theme.inputText,
              }}
            >
              {provider} follows
            </Text>
            {user && status === "success" ? (
              <View
                accessibilityLabel={`${authors.length} followed accounts`}
                style={{
                  borderRadius: 9999,
                  borderWidth: 0.5,
                  minWidth: 20,
                  height: 20,
                  paddingHorizontal: 4,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: chip.background,
                  borderColor: chip.border,
                  boxShadow: chip.shadows,
                }}
              >
                <Text
                  style={{
                    fontFamily: "SofiaProBold",
                    fontSize: 10,
                    fontVariant: ["tabular-nums"],
                    color: theme.inputText,
                  }}
                >
                  {authors.length}
                </Text>
              </View>
            ) : null}
          </View>
          <IconButton3D
            accessibilityLabel="Search asocialmedia"
            size={40}
            iconSize={20}
            icon={Search}
            onPress={() => useSearchStore.getState().open()}
          />
        </View>
      </View>
      {user && status !== "signed-out" ? (
        <View
          className="flex-1 px-4 pt-2"
          style={{ gap: 12, paddingBottom: insets.bottom + 16 }}
        >
          <SettingsCard
            padded={false}
            style={{ flex: 1, gap: 12, padding: 14 }}
          >
            {authors.length > 0 ? (
              <SettingsInput
                hideLabel
                label="Search followed accounts"
                leadingIcon={Search}
                placeholder="Search by name or handle"
                value={search}
                onChangeText={setSearch}
              />
            ) : null}
            <FlatList
              ItemSeparatorComponent={FollowRowSeparator}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={{ flexGrow: 1 }}
              data={matches}
              keyExtractor={(item) => item.did}
              ListEmptyComponent={emptyState}
              style={{ flex: 1 }}
              renderItem={({ item }) => (
                <View className="flex-row items-center gap-3 px-1 py-3">
                  <Pressable
                    accessibilityLabel={`Open @${item.handle}'s ${provider} profile`}
                    accessibilityRole="link"
                    className="flex-1 flex-row items-center gap-3"
                    onPress={() =>
                      router.push({
                        pathname: "/external-profile",
                        params: { actor: item.did },
                      })
                    }
                  >
                    <ExternalFollowAvatar author={item} />
                    <View className="flex-1">
                      <Text
                        numberOfLines={1}
                        style={{
                          fontFamily: "SofiaProBold",
                          fontSize: 15,
                          color: theme.inputText,
                        }}
                      >
                        {item.displayName || item.handle}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={{
                          fontFamily: "SofiaProReg",
                          fontSize: 13,
                          color: theme.dividerText,
                        }}
                      >
                        @{item.handle}
                        {item.status === "active" ? "" : ` · ${item.status}`}
                      </Text>
                    </View>
                  </Pressable>
                  <SettingsButton
                    label="Unfollow"
                    tone="surface"
                    size="sm"
                    disabled={Boolean(removing)}
                    loading={removing === item.did}
                    onPress={() => {
                      void remove(item.did);
                    }}
                  />
                </View>
              )}
            />
          </SettingsCard>
          {status === "success" && !query ? (
            <Gradient3D
              colors={["#ff9500", "#e65500"]}
              radius={16}
              shadows={orangeSurfaceShadows(isDark)}
              style={{
                alignItems: "center",
                alignSelf: "stretch",
                flexDirection: "row",
                gap: 12,
                justifyContent: "flex-start",
                paddingHorizontal: 14,
                paddingVertical: 12,
              }}
            >
              <View
                style={{
                  alignItems: "center",
                  backgroundColor: "rgba(255,255,255,0.16)",
                  borderColor: "rgba(255,255,255,0.38)",
                  borderRadius: 12,
                  borderWidth: 1,
                  boxShadow:
                    "inset 0 1px 1px rgba(255,255,255,0.34), inset 0 -1px 2px rgba(0,25,70,0.16), 0 1px 2px rgba(0,30,80,0.18)",
                  height: 32,
                  justifyContent: "center",
                  width: 32,
                }}
              >
                <Info color="#ffffff" size={16} />
              </View>
              <Text
                style={{
                  color: "#ffffff",
                  flex: 1,
                  fontFamily: "SofiaProMed",
                  fontSize: 12,
                  lineHeight: 17,
                }}
              >
                {source === "mastodon"
                  ? "These follows stay in ASM."
                  : "These follows stay in ASM even if you disconnect Bluesky."}
              </Text>
            </Gradient3D>
          ) : null}
        </View>
      ) : (
        <View className="p-4">
          <SettingsButton
            label="Sign in to manage follows"
            onPress={() => router.push("/login")}
          />
        </View>
      )}
    </View>
  );
}
