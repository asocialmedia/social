import type { LemmyPost, LemmyReplyNode } from "@asm/protocols/contracts";
import { useCallback, useRef, useState } from "react";
import type { ReactElement, ReactNode, Ref, RefObject } from "react";
import { FlatList, ScrollView, View } from "react-native";
import type {
  FlatListProps,
  ScrollViewInstance,
  ScrollViewProps,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { usePullToRefresh } from "@/components/feedback/use-pull-to-refresh";
import {
  advanceOwnedHeader,
  nextFeedMotion,
} from "@/features/feed/lib/header-visibility";
import type { FeedMotion } from "@/features/feed/lib/header-visibility";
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

  const {
    nativeScrollGesture,
    onScroll: handleScroll,
    onScrollEndDrag: handleScrollEndDrag,
  } = pull;
  const renderScrollComponent = useCallback(
    (props: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }) => (
      <ReaderScrollView {...props} gesture={nativeScrollGesture} />
    ),
    [nativeScrollGesture]
  );
  const headerHeight = useRef(0);
  const direction = useRef({ baseline: 0, hidden: false });
  const motion = useRef<FeedMotion>("idle");
  const revealed = useRef(false);
  const [mode, setMode] =
    useState<ReturnType<typeof lemmyHeaderMode>>("expanded");
  const {
    onScrollBeginDrag: callerBeginDrag,
    onScrollEndDrag: callerEndDrag,
    onMomentumScrollBegin: callerMomentumBegin,
    onMomentumScrollEnd: callerMomentumEnd,
  } = listProps;
  const handleBeginDrag: NonNullable<
    FlatListProps<ReaderItem>["onScrollBeginDrag"]
  > = (event) => {
    motion.current = "drag";
    revealed.current = false;
    direction.current.baseline = Math.max(0, event.nativeEvent.contentOffset.y);
    callerBeginDrag?.(event);
  };
  const handleMomentumBegin: NonNullable<
    FlatListProps<ReaderItem>["onMomentumScrollBegin"]
  > = (event) => {
    motion.current = nextFeedMotion(motion.current, "beginMomentum");
    callerMomentumBegin?.(event);
  };
  const handleMomentumEnd: NonNullable<
    FlatListProps<ReaderItem>["onMomentumScrollEnd"]
  > = (event) => {
    motion.current = nextFeedMotion(motion.current, "endMomentum");
    callerMomentumEnd?.(event);
  };
  const handleOwnedEndDrag: NonNullable<
    FlatListProps<ReaderItem>["onScrollEndDrag"]
  > = (event) => {
    motion.current = nextFeedMotion(motion.current, "endDrag");
    handleScrollEndDrag();
    callerEndDrag?.(event);
  };
  const handleFeedScroll: typeof handleScroll = (event) => {
    handleScroll(event);
    const offset = event.nativeEvent.contentOffset.y;
    revealed.current = advanceOwnedHeader(
      direction.current,
      offset,
      COMMUNITY_HIDE_AFTER,
      motion.current,
      revealed.current
    );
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
        <View style={{ flex: 1 }}>
          <FlatList
            {...LIST_VIRTUALIZATION_PROPS}
            {...listProps}
            ref={listRef}
            renderScrollComponent={renderScrollComponent}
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
            onScrollBeginDrag={stickyHeader ? handleBeginDrag : callerBeginDrag}
            onScrollEndDrag={
              stickyHeader ? handleOwnedEndDrag : handleScrollEndDrag
            }
            onMomentumScrollBegin={
              stickyHeader ? handleMomentumBegin : callerMomentumBegin
            }
            onMomentumScrollEnd={
              stickyHeader ? handleMomentumEnd : callerMomentumEnd
            }
          />
        </View>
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
