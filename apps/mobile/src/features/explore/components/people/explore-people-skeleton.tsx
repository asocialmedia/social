import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated from "react-native-reanimated";

import { useSkeletonPulse } from "@/components/feedback/use-skeleton-pulse";
import { useAppTheme } from "@/theme";

import { exploreColumns } from "../../lib/explore-navigation";

function SkeletonCard({ variant }: { variant: "header" | "new" | "standard" }) {
  const { theme } = useAppTheme();
  const pulse = useSkeletonPulse();
  const block = { backgroundColor: theme.dividerLine };

  if (variant === "new") {
    return (
      <Animated.View
        style={[
          styles.card,
          styles.padded,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            opacity: pulse,
          },
        ]}
      >
        <View style={styles.newRow}>
          <View style={[block, styles.newAvatar]} />
          <View style={styles.newCopy}>
            <View style={[block, styles.lineShort]} />
            <View style={[block, styles.lineTiny]} />
          </View>
        </View>
        <View style={[block, styles.follow]} />
      </Animated.View>
    );
  }

  if (variant === "header") {
    return (
      <Animated.View
        style={[
          styles.card,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            opacity: pulse,
          },
        ]}
      >
        <View style={[block, styles.banner]} />
        <View style={styles.bannerBody}>
          <View style={[block, styles.headerAvatar]} />
          <View style={[block, styles.lineShort, styles.gapTop]} />
          <View style={[block, styles.lineTiny]} />
          <View style={[block, styles.lineFull, styles.gapTop]} />
          <View style={[block, styles.follow]} />
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      style={[
        styles.card,
        styles.padded,
        {
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          opacity: pulse,
        },
      ]}
    >
      <View style={[block, styles.stdAvatar]} />
      <View style={[block, styles.lineShort, styles.gapTop]} />
      <View style={[block, styles.lineTiny]} />
      <View style={[block, styles.lineFull, styles.gapTop]} />
      <View style={[block, styles.follow]} />
    </Animated.View>
  );
}

export function ExplorePeopleDirectorySkeleton({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { width } = useWindowDimensions();
  const columns = exploreColumns(width, "people");
  const variants = ["header", "new", "standard"] as const;
  return (
    <View
      accessibilityLabel="Loading people"
      accessibilityRole="progressbar"
      style={styles.grid}
    >
      {Array.from({ length: columns }, (_, column) => (
        <View style={styles.col} key={column}>
          {Array.from({ length: compact ? 1 : 3 }, (_row, index) => (
            <SkeletonCard
              key={index}
              variant={
                variants[(index + column) % variants.length] ?? "standard"
              }
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { height: 96, width: "100%" },
  bannerBody: { gap: 6, padding: 12, paddingTop: 0 },
  card: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
    overflow: "hidden",
  },
  col: { flex: 1 },
  follow: { borderRadius: 9999, height: 32, marginTop: 8, width: "100%" },
  gapTop: { marginTop: 6 },
  grid: { flexDirection: "row", gap: 16 },
  headerAvatar: { borderRadius: 14, height: 56, marginTop: -28, width: 56 },
  lineFull: { borderRadius: 6, height: 12, width: "92%" },
  lineShort: { borderRadius: 6, height: 13, width: "70%" },
  lineTiny: { borderRadius: 6, height: 10, width: "48%" },
  newAvatar: { borderRadius: 13, height: 40, width: 40 },
  newCopy: { flex: 1, gap: 5 },
  newRow: { alignItems: "center", flexDirection: "row", gap: 10 },
  padded: { gap: 6, padding: 12 },
  stdAvatar: { borderRadius: 14, height: 44, width: 44 },
});
