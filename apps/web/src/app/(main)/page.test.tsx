import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";

let session: { user: { id: string } } | null = null;
const readGuestFeed = mock(() =>
  Promise.reject(new Error("Bluesky snapshot unavailable"))
);
mock.module("@/lib/posts/guest-bluesky-feed", () => ({
  getGuestBlueskyFeed: readGuestFeed,
  guestDiscoveryLocale: () => "en",
}));
mock.module("next/server", () => ({ connection: () => Promise.resolve() }));
mock.module("@/lib/auth/session-context", () => ({
  useSession: () => session ?? { user: null },
}));
mock.module("@/lib/auth/session", () => ({
  getSessionFromApi: () => Promise.resolve(session),
}));
mock.module("@/hooks/users/use-user-data", () => ({
  getUserData: (id: string) => Promise.resolve({ id }),
}));
mock.module("@/lib/posts/server-feed", () => ({
  getRecentPostDataForCrawl: () =>
    Promise.resolve([{ content: "Earlier ASM post", id: "native" }]),
}));
mock.module("@/lib/seo/seo", () => ({
  getPostUrl: () => "https://asocialmedia.cc/posts/native",
}));
mock.module("@/components/posts/editor/post-editor", () => ({
  default: () => <form aria-label="Home composer" />,
}));
mock.module("@/components/layouts/skeletons/home-skeleton", () => ({
  default: () => null,
}));
mock.module("./client-home", () => ({
  default: ({
    composer,
    initialGuestPosts,
  }: {
    composer?: ReactNode;
    initialGuestPosts?: { content: string }[];
  }) => (
    <main>
      {composer}
      {initialGuestPosts?.map((post) => (
        <p key={post.content}>{post.content}</p>
      ))}
    </main>
  ),
}));
const { default: Page } = await import("./page");

test("guest home renders earlier ASM posts without waiting for a Bluesky snapshot", async () => {
  session = null;
  const html = await new Response(
    await renderToReadableStream(<Page />)
  ).text();
  expect(html).not.toContain('aria-label="Home composer"');
  expect(html).toContain("Earlier ASM post");
  expect(readGuestFeed).not.toHaveBeenCalled();
});

test("signed-in home retains the composer in its server-rendered slot", async () => {
  session = { user: { id: "local-audit" } };
  readGuestFeed.mockClear();
  const html = await new Response(
    await renderToReadableStream(<Page />)
  ).text();
  expect(html).toContain('aria-label="Home composer"');
  expect(readGuestFeed).not.toHaveBeenCalled();
});
