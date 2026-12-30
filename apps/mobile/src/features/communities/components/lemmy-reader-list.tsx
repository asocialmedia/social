import type { LemmyPost, LemmyReplyNode } from "@asm/protocols/contracts";
import { useState } from "react";
import type { Ref, RefObject } from "react";
import { FlatList, ScrollView, View } from "react-native";
import type {
  FlatListProps,
  ScrollViewInstance,
  ScrollViewProps,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import { LIST_VIRTUALIZATION_PROPS } from "@/lib/layout/list-virtualization";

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
  "onRefresh" | "refreshing" | "refreshControl" | "onScroll" | "onScrollEndDrag"
> & {
  listRef: RefObject<FlatList<ReaderItem> | null>;
  discussion: boolean;
  failed: boolean;
  refetch: () => Promise<void>;
};

export function LemmyReaderList({
  listRef,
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
  return (
    <GestureDetector gesture={pull.gesture}>
      <View collapsable={false} style={{ flex: 1, overflow: "hidden" }}>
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
          onScroll={handleScroll}
          onScrollEndDrag={handleScrollEndDrag}
        />
        {pull.loader}
      </View>
    </GestureDetector>
  );
}
