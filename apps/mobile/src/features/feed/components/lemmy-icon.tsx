import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import Svg, { Path } from "react-native-svg";

export function LemmyIcon({
  color,
  size = 16,
}: {
  color: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill={color} d={lemmyIconPath} />
    </Svg>
  );
}
