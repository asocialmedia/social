import { Redirect, useLocalSearchParams } from "expo-router";

import { externalProfileTarget } from "@/features/network/lib/external-target";

export default function BlueskyProfileLink() {
  const { actor } = useLocalSearchParams();
  return <Redirect href={externalProfileTarget(actor, "bluesky") ?? "/"} />;
}
