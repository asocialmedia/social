import { externalProvider } from "@asm/protocols/discovery";
import { Text, View } from "react-native";
import { z } from "zod";

import { PageBoundary } from "@/components/feedback/page-boundary";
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
  const query = useProtocolPages<FeedPost, z.infer<typeof cursorSchema>>(
    `external-responses:${network.viewer}:${uri}`,
    async (cursor, signal, previous) => {
      const params = new URLSearchParams({ kind: "responses", uri });
      if (cursor) {
        params.set("cursor", JSON.stringify(cursor));
      }
      const page = responseSchema.parse(
        await networkRequest(
          `/api/protocols/${externalProvider(uri)}/interactions?${params}`,
          {
            signal,
          }
        )
      );
      return page.cursor &&
        previous.some((prior) => prior.cursor?.id === page.cursor?.id)
        ? { ...page, cursor: null }
        : page;
    }
  );
  const items = normalizePostsData([
    ...new Map(query.items.map((post) => [post.id, post])).values(),
  ]);
  const nextPage =
    query.hasMore && !query.loading && !query.loadingMore && !query.error ? (
      <PageBoundary
        onReach={() => {
          void query.fetchNext();
        }}
      />
    ) : null;
  if (hideWhenEmpty && !query.error && !items.length) {
    return nextPage;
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
      {nextPage}
    </View>
  );
}
