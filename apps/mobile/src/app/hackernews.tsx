import { Redirect } from "expo-router";

export default function LegacyHackerNews() {
  return <Redirect href="/world?source=hackernews" />;
}
