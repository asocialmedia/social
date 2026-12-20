import { useRouter } from "expo-router";
// oxlint-disable react/todo -- Async mutations release their guard after success and failure.
import { ArrowLeft, Search } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { toast } from "@/components/feedback/toast";
import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import {
  SettingsInput,
  SettingsButton,
} from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { useExternalFollowRevision } from "../state/use-external-follow";
import { BlueskyIcon } from "./bluesky-icon";
import { FeedErrorState } from "./feed-error-state";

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
  return <ExternalFollowingContent key={user?.id ?? "guest"} />;
}

function ExternalFollowingContent() {
  const { user } = useSessionContext();
  const router = useRouter();
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState("");
  const revision = useExternalFollowRevision(
    (state) => state.revisions[user?.id ?? "guest"] ?? 0
  );
  const [authors, setAuthors] = useState<Author[]>([]);
  const [status, setStatus] = useState<"loading" | "success" | "error">(
    "loading"
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!user) {
        return;
      }
      try {
        const cookie = await authClient.getCookie();
        const response = await fetch(
          `${getApiBaseUrl()}/api/protocols/bluesky/follows`,
          {
            headers: {
              "x-asm-client": "mobile",
              ...(cookie ? { cookie } : {}),
            },
            signal,
          }
        );
        if (!response.ok) {
          throw new Error("Follow list unavailable");
        }
        const next = schema.parse(await response.json());
        if (!signal.aborted) {
          setAuthors(next.authors);
          setStatus("success");
        }
      } catch {
        if (!signal.aborted) {
          setStatus("error");
        }
      }
    },
    [user]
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
      const cookie = await authClient.getCookie();
      const response = await fetch(
        `${getApiBaseUrl()}/api/protocols/bluesky/follows`,
        {
          body: JSON.stringify({ active: false, actor: did }),
          headers: {
            "content-type": "application/json",
            "x-asm-client": "mobile",
            ...(cookie ? { cookie } : {}),
          },
          method: "POST",
          signal: AbortSignal.timeout(20_000),
        }
      );
      if (!response.ok) {
        throw new Error("Unfollow failed");
      }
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
    : "Visit a Bluesky profile in ASM and choose Follow.";
  if (status === "loading") {
    emptyMessage = "Loading followed accounts…";
  }
  const matches = authors.filter((author) =>
    `${author.displayName} @${author.handle}`.toLowerCase().includes(query)
  );
  return (
    <View
      style={{ backgroundColor: theme.cardBg, flex: 1, paddingTop: insets.top }}
    >
      <View className="gap-3 p-4">
        <View className="flex-row items-center gap-3">
          <SettingsButton
            size="sm"
            label="Back"
            leadingIcon={ArrowLeft}
            tone="gray"
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/settings")
            }
          />
          <Text
            className="flex-1"
            style={{
              fontFamily: "SofiaProBold",
              fontSize: 20,
              color: theme.inputText,
            }}
          >
            Bluesky follows
          </Text>
          <BlueskyIcon size={24} />
        </View>
        <Text style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}>
          These follows stay in ASM even if you disconnect Bluesky.
        </Text>
        {user && authors.length > 0 ? (
          <SettingsInput
            hideLabel
            label="Search followed accounts"
            leadingIcon={Search}
            placeholder="Search by name or handle"
            value={search}
            onChangeText={setSearch}
          />
        ) : null}
      </View>
      {user ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          data={matches}
          keyExtractor={(item) => item.did}
          ListEmptyComponent={
            status === "error" ? (
              <FeedErrorState
                message="Couldn't load followed accounts."
                onRetry={() => {
                  setStatus("loading");
                  void load(AbortSignal.timeout(15_000));
                }}
              />
            ) : (
              <Text
                className="p-6 text-center"
                style={{ color: theme.dividerText }}
              >
                {emptyMessage}
              </Text>
            )
          }
          renderItem={({ item }) => (
            <View className="flex-row items-center gap-3 px-4 py-3">
              <Pressable
                accessibilityRole="link"
                className="flex-1 flex-row items-center gap-3"
                onPress={() =>
                  router.push({
                    pathname: "/external-profile",
                    params: { actor: item.did },
                  })
                }
              >
                <UserAvatar seed={item.did} size={44} url={null} />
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
                tone="gray"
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
      ) : (
        <SettingsButton
          label="Sign in to manage follows"
          onPress={() => router.push("/login")}
        />
      )}
    </View>
  );
}
