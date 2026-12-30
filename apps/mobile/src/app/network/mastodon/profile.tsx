import { Redirect, useLocalSearchParams } from "expo-router";

import { externalProfileTarget } from "@/features/network/lib/external-target";

export default function MastodonProfileLink() {
  const { actor } = useLocalSearchParams();
  return <Redirect href={externalProfileTarget(actor, "mastodon") ?? "/"} />;
}
