import { Host, BottomSheet, Column } from "@expo/ui";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import { create } from "zustand";

import { UserAvatar } from "@/components/avatar/user-avatar";
import { useSessionContext } from "@/features/auth/state/session";
import { BioContent } from "@/features/home/components/bio-content";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { cachedExternalAuthor } from "../lib/external-cache";
import { useBlueskyProfile } from "../state/use-bluesky-profile";
import { useExternalFollow } from "../state/use-external-follow";
import { BlueskyWarning } from "./bluesky-warning";
import { ExternalSourceIcon } from "./mastodon-icon";

export const useExternalAuthorPreview = create<{
  actor: string | null;
  open: (actor: string) => void;
  close: () => void;
}>((set) => ({
  actor: null,
  close: () => set({ actor: null }),
  open: (actor) => set({ actor }),
}));
export function ExternalAuthorPreview() {
  const actor = useExternalAuthorPreview((state) => state.actor);
  return actor ? (
    <ExternalAuthorPreviewContent key={actor} actor={actor} />
  ) : null;
}
function ExternalAuthorPreviewContent({ actor }: { actor: string }) {
  const { user } = useSessionContext();
  const close = useExternalAuthorPreview((state) => state.close);
  const router = useRouter();
  const { theme } = useAppTheme();
  const query = useBlueskyProfile(actor);
  const author =
    query.error && actor.startsWith("https://")
      ? undefined
      : (query.data ?? cachedExternalAuthor(actor));
  const follow = useExternalFollow(author?.id ?? actor, Boolean(author));
  return (
    <Host>
      <BottomSheet isPresented onDismiss={close} snapPoints={["half", "full"]}>
        <Column>
          <View className="gap-3 p-5">
            {author ? (
              <BlueskyWarning key={author.id} item={{ author }}>
                <>
                  <UserAvatar
                    size={64}
                    url={author.avatarUrl}
                    seed={author.id}
                  />
                  <View className="flex-row items-center gap-2">
                    <Text
                      selectable
                      className="font-sofiaProSoftBold text-lg"
                      style={{ color: theme.inputText }}
                    >
                      {author.displayName}
                    </Text>
                    <ExternalSourceIcon source={author.source} />
                  </View>
                  <Text
                    className="font-sofiaProSoft"
                    selectable
                    style={{ color: theme.dividerText }}
                  >
                    @{author.handle}
                  </Text>
                  {author.description ? (
                    <BioContent
                      apiBase={getApiBaseUrl()}
                      bio={author.description}
                      sourceProvider={author.source}
                    />
                  ) : null}
                  {user ? (
                    <SettingsButton
                      label={
                        follow.following ? "Following in ASM" : "Follow in ASM"
                      }
                      disabled={follow.pending}
                      onPress={() => {
                        void follow.toggle();
                      }}
                    />
                  ) : null}
                </>
              </BlueskyWarning>
            ) : (
              <Text
                className="font-sofiaProSoft"
                style={{ color: theme.dividerText }}
              >
                {query.loading ? "Loading profile…" : query.error}
              </Text>
            )}
            {query.error ? (
              <SettingsButton
                label="Retry profile"
                tone="gray"
                onPress={() => {
                  void query.refetch();
                }}
              />
            ) : null}
            <SettingsButton
              label="View full profile"
              tone="gray"
              onPress={() => {
                close();
                router.push({
                  params: { actor },
                  pathname: "/external-profile",
                });
              }}
            />
          </View>
        </Column>
      </BottomSheet>
    </Host>
  );
}
