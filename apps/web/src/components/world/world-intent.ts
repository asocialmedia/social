import type { QueryClient } from "@tanstack/react-query";

// The persistent shell only needs the World reader once a navigation is likely.
export function warmWorldOnIntent(client: QueryClient, viewer: string) {
  void import("./world-browse")
    .then(({ warmWorld }) => warmWorld(client, viewer))
    .catch(() => {
      // Navigation owns error reporting if a speculative import fails.
    });
}
