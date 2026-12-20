import { Redirect } from "expo-router";

// Old deep links open the shared library. Amplifications live on profiles.
export default function ExternalLibraryRoute() {
  return <Redirect href="/bookmarks" />;
}
