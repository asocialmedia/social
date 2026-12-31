// asocialmedia web push service worker.
//
// Scope: push notifications only. It deliberately does NOT intercept fetch or
// cache anything (the app already has its own offline handling via the Next.js
// router), so registering it cannot regress page loads - a bad service worker
// that caches is far worse than no service worker.
//
// The server sends a JSON payload shaped by @asm/notifications:
//   { title, body, path, tag, image?, focus? }
// `path` is a root-relative app route the notification should open.

self.addEventListener("push", (event) => {
  if (!event.data) {
    return;
  }

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { body: event.data.text() };
  }

  const title = payload.title || "asocialmedia";
  const path = payload.path || "/notifications";
  const options = {
    badge: "/favicon/notification-badge.png",
    body: payload.body || "",
    data: { path },
    icon: "/favicon/android-chrome-192x192.png",
    renotify: Boolean(payload.tag),
    // The tag collapses repeats for the same post/eddie, matching the grouped
    // feed rows; renotify keeps a new activity alerting even when it replaces
    // an older one with the same tag.
    tag: payload.tag,
  };

  if (payload.image) {
    try {
      const image = new URL(payload.image, self.location.origin);
      if (
        image.origin === self.location.origin &&
        image.pathname.startsWith("/api/media/")
      ) {
        options.image = image.href;
      }
    } catch {
      // A malformed image must not cost the user the alert.
    }
  }
  const show = () => self.registration.showNotification(title, options);
  if (path.startsWith("/messages") || path.includes("/chat/")) {
    event.waitUntil(
      isReadingChat(path, payload.focus)
        .catch(() => false)
        .then((reading) => (reading ? undefined : show()))
    );
  } else {
    event.waitUntil(show());
  }
});

// A client URL can be stale after a Next.js history update. Ask the
// focused page for its actual route and let old clients time out.
const foregroundUrl = (client) => {
  if (typeof client.postMessage !== "function") {
    return Promise.resolve(client.url);
  }
  // oxlint-disable-next-line promise/avoid-new -- MessageChannel and its timeout use callbacks.
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (value) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(client.url), 300);
    channel.port1.addEventListener("message", (event) => finish(event.data), {
      once: true,
    });
    channel.port1.start();
    client.postMessage({ type: "asm-notification-route" }, [channel.port2]);
  });
};

const isReadingChat = async (path, focus) => {
  const destination = new URL(path, self.location.origin);
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const matches = await Promise.all(
    clients.map(async (client) => {
      if (!client.focused || client.visibilityState !== "visible") {
        return false;
      }
      const url = await foregroundUrl(client);
      if (!url) {
        return false;
      }
      const current = new URL(url);
      if (
        destination.pathname.includes("/chat/") &&
        current.pathname === destination.pathname
      ) {
        return true;
      }
      if (
        current.pathname !== "/messages" ||
        destination.pathname !== "/messages"
      ) {
        return false;
      }
      const conversation = current.searchParams.get("c");
      if (!conversation) {
        return false;
      }
      if (conversation === destination.searchParams.get("c")) {
        return true;
      }
      if (typeof focus === "string") {
        const [nonce, digest] = focus.split(".");
        const bytes = new TextEncoder().encode(`${nonce}:${conversation}`);
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return (
          Array.from(new Uint8Array(hash), (byte) =>
            byte.toString(16).padStart(2, "0")
          ).join("") === digest
        );
      }
      return false;
    })
  );
  return matches.some(Boolean);
};

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = event.notification.data?.path || "/notifications";
  const target = new URL(path, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        includeUncontrolled: true,
        type: "window",
      });
      // Focus an existing tab already on the target instead of opening a
      // duplicate; otherwise reuse any open tab and navigate it.
      for (const client of clientList) {
        if (client.url === target && "focus" in client) {
          return client.focus();
        }
      }
      const [firstClient] = clientList;
      if (firstClient && "navigate" in firstClient) {
        return firstClient.navigate(target).then(() => firstClient.focus());
      }
      return self.clients.openWindow(target);
    })()
  );
});
