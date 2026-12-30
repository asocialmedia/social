import { externalProvider } from "@asm/protocols/discovery";
import { Text, View } from "react-native";
import { z } from "zod";

import type { FeedPost } from "@/features/feed/lib/feed-types";
import { normalizePostsData } from "@/features/feed/lib/feed-types";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useProtocolPages } from "@/features/network/state/use-protocol-pages";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

import { FeedSkeleton } from "./feed-skeleton";
import { ManagedPostCard } from "./managed-post-card";

const cursorSchema = z.object({ createdAt: z.string(), id: z.string() });
const responseSchema = z.object({
  cursor: cursorSchema.nullable(),
  items: z.array(
    z.custom<FeedPost>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        "id" in value &&
        typeof value.id === "string"
    )
  ),
});
export function ExternalResponses({
  uri,
  hideWhenEmpty = false,
}: {
  uri: string;
  hideWhenEmpty?: boolean;
}) {
  const network = useNetworkSettings();

  const { theme } = useAppTheme();
  const query = useProtocolPages(
    `external-responses:${network.viewer}:${uri}`,
    async (cursor: z.infer<typeof cursorSchema> | null, signal) => {
      const params = new URLSearchParams({ kind: "responses", uri });
      if (cursor) {
        params.set("cursor", JSON.stringify(cursor));
      }
      return responseSchema.parse(
        await networkRequest(
          `/api/protocols/${externalProvider(uri)}/interactions?${params}`,
          {
            signal,
          }
        )
      );
    }
  );
  const items = normalizePostsData([
    ...new Map(query.items.map((post) => [post.id, post])).values(),
  ]);
  if (hideWhenEmpty && !query.loading && !query.error && !items.length) {
    return null;
  }
  return (
    <View className="gap-3 pt-4">
      <Text
        className="font-sofiaProSoftBold px-4 text-base"
        style={{ color: theme.inputText }}
      >
        Responses on asocialmedia
      </Text>
      {items.map((post, index) => (
        <ManagedPostCard
          key={post.id}
          post={post}
          hasThreadParent={Boolean(
            post.parentPostId &&
            items.some((parent) => parent.id === post.parentPostId)
          )}
          hasThreadChild={items[index + 1]?.parentPostId === post.id}
          onChanged={() => {
            void query.refresh();
          }}
        />
      ))}
      {(query.loading && !items.length) || query.loadingMore ? (
        <FeedSkeleton count={1} source="asm" />
      ) : null}
      {!query.loading && !items.length && !query.error ? (
        <Text
          className="font-sofiaProSoft px-4"
          style={{ color: theme.dividerText }}
        >
          No responses yet. Use Respond to post a fleet.
        </Text>
      ) : null}
      {query.error ? (
        <>
          <Text
            selectable
            className="font-sofiaProSoft px-4"
            style={{ color: theme.dividerText }}
          >
            {query.error}
          </Text>
          <SettingsButton
            label="Retry responses"
            tone="gray"
            onPress={() => {
              void (query.hasMore ? query.fetchNext() : query.refresh());
            }}
          />
        </>
      ) : null}
      {query.hasMore && !query.loadingMore ? (
        <SettingsButton
          label="More responses"
          onPress={() => {
            void query.fetchNext();
          }}
        />
      ) : null}
    </View>
  );
}
