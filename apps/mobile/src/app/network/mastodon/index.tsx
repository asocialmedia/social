import { Redirect, useLocalSearchParams } from "expo-router";

import { externalPostTarget } from "@/features/network/lib/external-target";

export default function MastodonLink() {
  const { uri, media } = useLocalSearchParams();
  return <Redirect href={externalPostTarget(uri, media, "mastodon") ?? "/"} />;
}
