import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import Svg, { Path, Rect } from "react-native-svg";

import { useAppTheme } from "@/theme";

export function LemmyIcon({
  size = 16,
  reversed = false,
}: {
  size?: number;
  reversed?: boolean;
}) {
  const { isDark } = useAppTheme();
  const onDark = isDark || reversed;
  return (
    <Svg
      width={size}
      height={size}
      viewBox={onDark ? "0 0 24 24" : "-3 -3 30 30"}
    >
      {onDark ? null : (
        <Rect x={-3} y={-3} width={30} height={30} rx={7} fill="#25282e" />
      )}
      <Path fillRule="evenodd" fill="#ffffff" d={lemmyIconPath} />
    </Svg>
  );
}
