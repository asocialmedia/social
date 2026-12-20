import { withViewTransition } from "@/lib/view-transition";

let pendingUntil = 0;
let origin = "";
export function openPostRoute(push: (path: string) => void, path: string) {
  const now = Date.now();
  if (origin === window.location.href && now < pendingUntil) {
    return;
  }
  origin = window.location.href;
  pendingUntil = now + 900;
  withViewTransition(() => push(path));
}
