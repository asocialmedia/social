import type { LemmyPost, LemmyReplyNode } from "@asm/protocols/contracts";
import { useRef, useState } from "react";
import type { ReactElement, ReactNode, Ref, RefObject } from "react";
import { Animated, FlatList, ScrollView, View } from "react-native";
import type {
  FlatListProps,
  ScrollViewInstance,
  ScrollViewProps,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { advanceHeaderScroll } from "@/features/feed/lib/header-visibility";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";

import {
  COMMUNITY_HIDE_AFTER,
  lemmyHeaderMode,
} from "../lib/community-header-identity";

type ReaderItem = LemmyPost | LemmyReplyNode;

// VirtualizedList supplies the cells and the scroll ref to the element
// returned by renderScrollComponent. Forward both to the native scroll view.
function ReaderScrollView({
  gesture,
  ...props
}: ScrollViewProps & {
  gesture: ReturnType<typeof usePullToRefresh>["nativeScrollGesture"];
  ref?: Ref<ScrollViewInstance>;
}) {
  return (
    <GestureDetector gesture={gesture}>
      <ScrollView {...props} />
    </GestureDetector>
  );
}

type ReaderListProps = Omit<
  FlatListProps<ReaderItem>,
  | "ListHeaderComponent"
  | "onRefresh"
  | "refreshing"
  | "refreshControl"
  | "onScroll"
  | "onScrollEndDrag"
> & {
  ListHeaderComponent?: ReactElement;
  stickyHeader?: { identity: ReactNode; sorts: ReactNode };
  listRef: RefObject<FlatList<ReaderItem> | null>;
  discussion: boolean;
  failed: boolean;
  refetch: () => Promise<void>;
};

export function LemmyReaderList({
  listRef,
  ListHeaderComponent,
  stickyHeader,
  discussion,
  failed,
  refetch,
  ...listProps
}: ReaderListProps) {
  // A sort, page change or foreground revalidation also loads data. Only a
  // deliberate pull should show the completion pill.
  const [refreshing, setRefreshing] = useState(false);
  const pull = usePullToRefresh({
    failed,
    refreshing,
    updatedMessage: discussion ? "Discussion updated" : "Community updated",
    onRefresh: async () => {
      setRefreshing(true);
      await refetch().finally(() => setRefreshing(false));
    },
  });

  const { onScroll: handleScroll, onScrollEndDrag: handleScrollEndDrag } = pull;
  const headerHeight = useRef(0);
  const direction = useRef({ baseline: 0, hidden: false });
  const [mode, setMode] =
    useState<ReturnType<typeof lemmyHeaderMode>>("expanded");
  const handleFeedScroll: typeof handleScroll = (event) => {
    handleScroll(event);
    const offset = event.nativeEvent.contentOffset.y;
    advanceHeaderScroll(direction.current, offset, COMMUNITY_HIDE_AFTER);
    const next = lemmyHeaderMode(
      headerHeight.current,
      offset,
      direction.current.hidden
    );
    if (next !== mode) {
      setMode(next);
    }
  };
  return (
    <GestureDetector gesture={pull.gesture}>
      <View collapsable={false} style={{ flex: 1, overflow: "hidden" }}>
        <Animated.View
          style={{ flex: 1, transform: [{ translateY: pull.pullShift }] }}
        >
          <FlatList
            {...LIST_VIRTUALIZATION_PROPS}
            {...listProps}
            ref={listRef}
            renderScrollComponent={(props) => (
              <ReaderScrollView {...props} gesture={pull.nativeScrollGesture} />
            )}
            alwaysBounceVertical
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            ListHeaderComponent={
              stickyHeader ? (
                <View
                  onLayout={(event) => {
                    headerHeight.current = event.nativeEvent.layout.height;
                  }}
                  accessibilityElementsHidden={mode !== "expanded"}
                  importantForAccessibility={
                    mode === "expanded" ? "auto" : "no-hide-descendants"
                  }
                >
                  {ListHeaderComponent}
                </View>
              ) : (
                ListHeaderComponent
              )
            }
            onScroll={stickyHeader ? handleFeedScroll : handleScroll}
            onScrollEndDrag={handleScrollEndDrag}
          />
        </Animated.View>
        {stickyHeader && mode !== "expanded" ? (
          <View className="absolute inset-x-0 top-0">
            {stickyHeader.identity}
            {mode === "sorts" ? stickyHeader.sorts : null}
          </View>
        ) : null}
        {pull.loader}
      </View>
    </GestureDetector>
  );
}
