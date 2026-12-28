import { mastodonMark, mastodonWhiteMark } from "@asm/protocols/contracts";
import { useId } from "react";
import Svg, { Path, Defs, LinearGradient, Stop } from "react-native-svg";

import { BlueskyIcon } from "./bluesky-icon";

export function MastodonIcon({
  reversed = false,
  size = 16,
}: { reversed?: boolean; size?: number } = {}) {
  const id = useId();
  if (reversed) {
    return (
      <Svg width={size} height={size} viewBox="0 0 74 79">
        <Path d={mastodonWhiteMark} fill="#fff" />
      </Svg>
    );
  }
  return (
    <Svg
      accessible
      accessibilityRole="image"
      accessibilityLabel="Mastodon"
      width={size}
      height={size}
      viewBox="0 0 75 79"
      fill="none"
    >
      <Defs>
        <LinearGradient
          id={id}
          x1="37.0692"
          y1="0"
          x2="37.0692"
          y2="79"
          gradientUnits="userSpaceOnUse"
        >
          <Stop stopColor="#6364FF" />
          <Stop offset="1" stopColor="#563ACC" />
        </LinearGradient>
      </Defs>
      <Path d={mastodonMark[0]} fill={`url(#${id})`} />
      <Path d={mastodonMark[1]} fill="#fff" />
    </Svg>
  );
}

export function ExternalSourceIcon({
  source,
  size = 16,
  reversed = false,
}: {
  reversed?: boolean;
  size?: number;
  source?: "bluesky" | "mastodon" | "asm";
}) {
  if (source === "mastodon") {
    return <MastodonIcon size={size} reversed={reversed} />;
  }
  return reversed ? (
    <BlueskyIcon color="#fff" size={size} />
  ) : (
    <BlueskyIcon size={size} />
  );
}
