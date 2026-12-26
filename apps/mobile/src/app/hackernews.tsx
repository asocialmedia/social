import { Redirect } from "expo-router";

export { RouteErrorBoundary as ErrorBoundary } from "@/components/feedback/route-error-boundary";

export default function LegacyHackerNews() {
  return <Redirect href="/world?source=hackernews" />;
}
