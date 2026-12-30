import { useWindowDimensions } from "react-native";

import { DiscoveryTabs } from "@/features/feed/components/discovery-tabs";
import type { ExploreTab } from "@/features/feed/state/tab-store";

import type { explorePages } from "../lib/explore-navigation";

export function ExploreFeedControls({
  active,
  pages,
  onChange,
}: {
  active: ExploreTab;
  pages: ReturnType<typeof explorePages>;
  onChange: (tab: ExploreTab) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  return (
    <DiscoveryTabs<ExploreTab>
      active={active}
      tabs={pages}
      labelTestID="explore-discovery-label"
      onDiscoveryChange={(feed) =>
        onChange(feed === "personalized" ? "for-you" : feed)
      }
      alignment={width >= 768 ? "start" : "center"}
      scrollable={width < 324 * Math.max(1, fontScale)}
      onChange={onChange}
    />
  );
}
