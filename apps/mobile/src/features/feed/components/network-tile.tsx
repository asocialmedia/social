import { Gradient3D } from "@/components/surface/gradient-3d";
import { blueskySurfaceShadows } from "@/components/surface/recipes";
import { useAppTheme } from "@/theme";

import { BlueskyIcon } from "./bluesky-icon";
import { MastodonIcon } from "./mastodon-icon";

export function NetworkTile({
  source = "bluesky",
}: {
  source?: "bluesky" | "mastodon";
}) {
  const { isDark } = useAppTheme();
  return (
    <Gradient3D
      colors={
        source === "bluesky" ? ["#159dff", "#0866df"] : ["#6364ff", "#563acc"]
      }
      radius={12}
      shadows={blueskySurfaceShadows(isDark, source)}
      style={{
        height: 36,
        width: 36,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {source === "bluesky" ? (
        <BlueskyIcon color="#fff" size={20} />
      ) : (
        <MastodonIcon reversed size={20} />
      )}
    </Gradient3D>
  );
}
