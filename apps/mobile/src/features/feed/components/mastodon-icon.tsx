import { mastodonMark, mastodonWhiteMark } from "@asm/protocols/contracts";
import { useId } from "react";
import Svg, { Path, Defs, LinearGradient, Stop } from "react-native-svg";

import { BlueskyIcon } from "./bluesky-icon";

export function MastodonIcon({
  reversed = false,
}: { reversed?: boolean } = {}) {
  const id = useId();
  if (reversed) {
    return (
      <Svg width={16} height={16} viewBox="0 0 74 79">
        <Path d={mastodonWhiteMark} fill="#fff" />
      </Svg>
    );
  }
  return (
    <Svg
      accessible
      accessibilityRole="image"
      accessibilityLabel="Mastodon"
      width={16}
      height={16}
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
  reversed = false,
}: {
  reversed?: boolean;
  source?: "bluesky" | "mastodon" | "asm";
}) {
  if (source === "mastodon") {
    return <MastodonIcon reversed={reversed} />;
  }
  return reversed ? <BlueskyIcon color="#fff" /> : <BlueskyIcon />;
}
