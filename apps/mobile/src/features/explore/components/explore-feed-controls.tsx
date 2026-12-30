import { useWindowDimensions } from "react-native";

import { FeedTabs } from "@/features/feed/components/feed-tabs";
import type { ExploreTab } from "@/features/feed/state/tab-store";

import { EXPLORE_PAGES } from "../lib/explore-navigation";

export function ExploreFeedControls({
  active,
  onChange,
}: {
  active: ExploreTab;
  onChange: (tab: ExploreTab) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <FeedTabs
      active={active}
      tabs={EXPLORE_PAGES}
      alignment={width >= 768 ? "start" : "center"}
      scrollable={width < 324 * Math.max(1, fontScale)}
      onChange={onChange}
    />
  );
}
