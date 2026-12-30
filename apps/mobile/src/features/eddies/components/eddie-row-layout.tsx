import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import { Path, Svg } from "react-native-svg";

import { useAppTheme } from "@/theme";

import {
  AVATAR_CENTER,
  COMMENT_INSET,
  COMMENT_TOP,
  computeEddieRailGeometry,
  RAIL_LEFT,
  RAIL_STROKE,
  REPLY_INDENT,
} from "../lib/eddie-rail";
import { MAX_EDDIE_DEPTH } from "../lib/eddie-tree";

// First-paint guess for the avatar's centre, refined by onLayout. Keeping the
// constant here documents the expected geometry without the rail depending on it.
const RAIL_GEOMETRY_SEED = { avatarCenter: AVATAR_CENTER, commentTop: 0 };

// The reply connector: a vertical run down the parent's avatar column that
// curves right into this reply's avatar, like web's rail.
//
// Split into three parts because neither shape alone can do the job in Yoga.
// The curve is an SVG, which is the only thing here that can draw an arc. But
// the rail has to run on to the bottom of the row for a non-last sibling, and a
// percentage height does not resolve against a content-sized parent - which is
// what truncated the original SVG and left the line hanging in space. So the
// run is a View (top/bottom, always resolves) and the SVG carries ONLY the
// fixed-size turn, with no percentage dimension and no negative origin to be
// clipped at the viewport edge.
export function EddieRail({
  avatarCenter,
  isLast,
}: {
  // Where the avatar's centre line actually landed, measured by the row. The
  // rail is drawn against this rather than a computed constant, so it cannot
  // drift from the avatar when padding, avatar size or nesting changes.
  avatarCenter: number;
  isLast: boolean;
}) {
  const { theme } = useAppTheme();
  const color = theme.cardBorder;
  const geometry = computeEddieRailGeometry(avatarCenter, isLast);
  return (
    <>
      {/* Vertical run into the turn. A last sibling stops at the turn; one that
          still has replies below carries on to the bottom of the row, so the
          whole thread reads as one unbroken channel. */}
      <View
        pointerEvents="none"
        style={[
          styles.railVertical,
          { backgroundColor: color },
          isLast ? { height: geometry.verticalHeight ?? 0 } : { bottom: 0 },
        ]}
      />
      {/* The turn, in a box sized to hold the arc plus half a stroke of bleed
          on every side, so the stroke is never clipped at the SVG viewport. */}
      <Svg
        height={geometry.curveBox}
        pointerEvents="none"
        style={[styles.railCurve, { top: geometry.curveTop }]}
        width={geometry.curveBox}
      >
        <Path
          d={`M ${geometry.railStroke / 2} ${geometry.railStroke / 2} A ${geometry.curveRadius} ${geometry.curveRadius} 0 0 0 ${geometry.curveBox - 1} ${geometry.curveBox - 1}`}
          fill="none"
          stroke={color}
          strokeWidth={geometry.railStroke}
        />
      </Svg>
      {/* Short run from the end of the arc into the avatar, tucked under its
          edge so no seam can open at the join. */}
      <View
        pointerEvents="none"
        style={[
          styles.railTail,
          {
            backgroundColor: color,
            top: geometry.tailTop,
            left: geometry.tailLeft,
            width: geometry.tailWidth,
          },
        ]}
      />
    </>
  );
}

export function EddieRowLayout({
  avatar,
  children,
  depth,
  hasReplies,
  mastodon = false,
  id,
  isLast,
  onLayoutRow,
  replies,
}: {
  avatar: ReactNode;
  children: ReactNode;
  depth: number;
  hasReplies: boolean;
  mastodon?: boolean;
  id: string;
  isLast: boolean;
  onLayoutRow?: (id: string, y: number) => void;
  replies: ReactNode;
}) {
  const { theme } = useAppTheme();
  const beyondCap = depth > MAX_EDDIE_DEPTH;
  // The rail is drawn from the avatar's real measured centre rather than a
  // computed constant, so it cannot drift from the avatar. Measured from
  // avatarWrap with alignSelf: "flex-start", which keeps it sized to the avatar
  // instead of stretched to the row - a stretched box reports the comment's
  // full height and threw the turn far below the avatar.
  // Seeded with AVATAR_CENTER so the first paint is already close, and each
  // handler no-ops when the value has not moved, so stable layouts cost nothing.
  const [rail, setRail] = useState(RAIL_GEOMETRY_SEED);
  const handleCommentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { y } = event.nativeEvent.layout;
      setRail((current) =>
        current.commentTop === y ? current : { ...current, commentTop: y }
      );
      onLayoutRow?.(id, y);
    },
    [id, onLayoutRow]
  );
  const handleAvatarLayout = useCallback((event: LayoutChangeEvent) => {
    const { height, y } = event.nativeEvent.layout;
    setRail((current) => {
      const avatarCenter = current.commentTop + y + height / 2;
      return current.avatarCenter === avatarCenter
        ? current
        : { ...current, avatarCenter };
    });
  }, []);

  return (
    <View style={[depth > 0 && !beyondCap && styles.nested]}>
      {depth > 0 && !beyondCap ? (
        <EddieRail avatarCenter={rail.avatarCenter} isLast={isLast} />
      ) : null}
      <View
        onLayout={handleCommentLayout}
        style={[styles.comment, mastodon && styles.mastodonReply]}
      >
        {/* Stub: hangs this comment's avatar down to where its replies begin, so
            the thread line reads as dropping off the parent. Scoped to the
            comment content block, its bottom: 0 terminates cleanly at the start
            of this comment's replies rather than trailing past the thread. */}
        {hasReplies ? (
          <View
            pointerEvents="none"
            style={[styles.stub, { backgroundColor: theme.cardBorder }]}
          />
        ) : null}
        <View style={styles.avatarWrap} onLayout={handleAvatarLayout}>
          {avatar}
        </View>
        <View style={styles.commentBody}>{children}</View>
      </View>
      {replies}
    </View>
  );
}

const styles = StyleSheet.create({
  // alignSelf stops the default row stretch from inflating this box to the full
  // comment height. The rail measures it to find the avatar's centre, and a
  // stretched box reports the row height, which threw the connector's turn well
  // below the avatar. Sized to its content it is exactly the avatar, so the
  // measurement is the avatar's real centre.
  avatarWrap: {
    alignSelf: "flex-start",
    position: "relative",
    zIndex: 1,
  },
  // paddingBottom is tighter than paddingTop: the actions row already carries
  // its own height, so equal padding left a visibly large gap under every
  // eddie before the next one (or the divider) began. relative anchors the
  // depth-0 stub to the content block rather than the whole thread.
  comment: {
    flexDirection: "row",
    gap: 10,
    paddingBottom: 6,
    paddingHorizontal: COMMENT_INSET,
    paddingTop: COMMENT_TOP,
    position: "relative",
  },
  commentBody: {
    flex: 1,
    minWidth: 0,
  },
  // Upstream Mastodon replies have no local action bar below the text.
  mastodonReply: {
    gap: 12,
    paddingTop: 15,
    paddingBottom: 15,
  },
  nested: {
    paddingLeft: REPLY_INDENT,
    position: "relative",
  },
  // The turn. Positioned so the arc's start sits on the vertical run's axis and
  // its end meets the reply avatar at its left edge. The box starts
  // one radius above AVATAR_CENTER (where the run hands off) and its left is
  // the rail's own left edge, so all three parts share one origin.
  railCurve: {
    left: RAIL_LEFT,
    position: "absolute",
  },
  // From the end of the arc into the avatar's left edge, overlapping by a
  // stroke so the join can never show a seam. The vertical position comes from
  // the measured avatar, so it is not set here.
  railTail: {
    height: RAIL_STROKE,
    position: "absolute",
  },
  railVertical: {
    left: RAIL_LEFT,
    position: "absolute",
    top: 0,
    width: RAIL_STROKE,
  },
  // Web's stub is `top-6` against its own AVATAR_CENTER of 24, i.e. the line
  // drops from the centre of the avatar. Native's AVATAR_CENTER is 30, so the
  // same relationship is expressed with the constant rather than a stale 24.
  // RAIL_LEFT centers the 2px stroke on RAIL_X, matching railVertical.
  stub: {
    bottom: 0,
    left: RAIL_LEFT,
    position: "absolute",
    top: AVATAR_CENTER,
    width: RAIL_STROKE,
  },
});
