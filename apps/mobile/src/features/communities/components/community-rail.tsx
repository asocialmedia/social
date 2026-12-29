import { Flame, Users, Zap } from "lucide-react-native";
import type { ReactElement } from "react";
import {
  FlatList,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import { SidebarHorizontalScroll } from "@/components/surface/sidebar-reveal";
import { SHOWS_SCROLL_INDICATOR } from "@/lib/layout/scroll-indicator";
import { useAppTheme } from "@/theme";

import { COMMUNITY_PAGE_GUTTER } from "../lib/community-discovery";

export function CommunityRail<T extends { id: string }>({
  communities,
  icon,
  renderCard,
  title,
}: {
  communities: T[];
  icon: "flame" | "users" | "zap";
  renderCard: (community: T, width: number) => ReactElement;
  title: string;
}) {
  const { width } = useWindowDimensions();
  const cardWidth = Math.max(1, width - COMMUNITY_PAGE_GUTTER * 2);
  const { theme } = useAppTheme();
  return (
    <View style={styles.root}>
      <View style={styles.heading}>
        <RailIcon kind={icon} />
        <Text style={[styles.title, { color: theme.inputText }]}>{title}</Text>
      </View>
      <SidebarHorizontalScroll>
        <FlatList
          contentContainerStyle={styles.track}
          horizontal
          data={communities}
          keyExtractor={(item) => item.id}
          initialNumToRender={2}
          windowSize={3}
          maxToRenderPerBatch={2}
          decelerationRate="fast"
          snapToInterval={cardWidth + 16}
          snapToAlignment="start"
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={SHOWS_SCROLL_INDICATOR}
          renderItem={({ item }) => renderCard(item, cardWidth)}
        />
      </SidebarHorizontalScroll>
    </View>
  );
}

function RailIcon({ kind }: { kind: "flame" | "users" | "zap" }) {
  if (kind === "flame") {
    return <Flame color="#f97316" fill="#f97316" size={20} />;
  }
  if (kind === "users") {
    return <Users color="#f97316" fill="#f97316" size={20} />;
  }
  return <Zap color="#f97316" fill="#f97316" size={20} />;
}

const styles = StyleSheet.create({
  heading: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
  },
  root: { gap: 12 },
  title: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 18,
    lineHeight: 28,
  },
  track: {
    gap: 16,
    paddingBottom: 4,
    paddingHorizontal: COMMUNITY_PAGE_GUTTER,
  },
});
