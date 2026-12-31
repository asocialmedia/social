import { expect, mock, test } from "bun:test";

import type { ExplorePeopleResponse } from "@asm/protocols/discovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("@/app/(main)/session-provider", () => ({
  useSession: () => ({ user: { id: "viewer" } }),
}));
mock.module("@/hooks/auth/use-require-auth", () => ({
  useRequireAuth: () => ({ isLoggedIn: true }),
}));
const settings = {
  ready: true,
  isError: false,
  scope: "default",
  refetch: mock(() => Promise.resolve()),
};
mock.module("@/hooks/feed/use-network-settings", () => ({
  useNetworkSettings: () => settings,
}));
mock.module("next/image", () => ({ default: () => null }));
mock.module("./explore-people-card", () => ({
  ExplorePeopleCard: () => null,
  PersonCardAvatar: () => null,
  PersonNetworkMark: () => null,
}));
mock.module("./explore-people-dialog", () => ({
  ExplorePeopleDialog: () => null,
}));

const { useExplorePeople } = await import("./use-explore-people");
const { ExplorePeopleBoard } = await import("./explore-people-view");
const { PeopleNewJoinsPanel } = await import("./explore-people-rail");

function Directory() {
  const controller = useExplorePeople(false);
  return (
    <>
      <ExplorePeopleBoard controller={controller} />
      <PeopleNewJoinsPanel
        error={controller.newJoinsError}
        people={controller.newJoins}
        totalNewJoiners={controller.newJoinsTotal}
        onPreview={(person) => controller.setPreviewPerson(person)}
      />
    </>
  );
}

function renderDirectory(overrides: Partial<ExplorePeopleResponse>) {
  const client = new QueryClient();
  const page: ExplorePeopleResponse = {
    items: [],
    nextCursor: null,
    partial: false,
    unavailableSources: [],
    ...overrides,
  };
  client.setQueryData(
    ["explore-people", "viewer", "default", "", "all", false, false],
    {
      pageParams: [null],
      pages: [page],
    }
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Directory />
    </QueryClientProvider>
  );
  client.clear();
  return html;
}

test("an empty continuation keeps automatic pagination without a manual button", () => {
  const pending = renderDirectory({ nextCursor: "another-page" });
  expect(pending).toContain("data-feed-sentinel");
  expect(pending).not.toContain("Load more people");
  expect(pending).not.toContain("No people match");
  expect(renderDirectory({})).toContain("No people match");
});

test("a failed New joins rail has no false empty message or zero count", () => {
  const failed = renderDirectory({ newJoinsUnavailable: true });
  expect(failed).toContain("Unavailable right now.");
  expect(failed).not.toContain("No new joins");
  expect(failed).not.toContain("0 joined in the last 7 days");
  expect(renderDirectory({ newJoins: [], newJoinsTotal: 0 })).toContain(
    "No new joins"
  );
});

function FailedPreferencesProbe() {
  const state = useExplorePeople(true);
  expect(state.isPending).toBe(false);
  expect(state.isError).toBe(true);
  expect(state.newJoinsLoading).toBe(false);
  state.retry();
  return null;
}

test("failed preferences stop the skeleton and retry the settings request", () => {
  settings.ready = false;
  settings.isError = true;
  const client = new QueryClient();
  try {
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <FailedPreferencesProbe />
      </QueryClientProvider>
    );
    expect(settings.refetch).toHaveBeenCalledTimes(1);
  } finally {
    client.clear();
    settings.ready = true;
    settings.isError = false;
  }
});

test("fresh directory data replaces a local unfollow in the list, preview and rail", async () => {
  const dom = new Window();
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom,
    document: dom.document,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const client = new QueryClient();
  const root = createRoot(document.createElement("div"));
  const person = {
    avatarUrl: null,
    bannerUrl: null,
    bio: null,
    displayName: "Ari",
    followers: 5,
    following: true,
    handle: "ari",
    href: "/ari",
    id: "ari",
    isNew: false,
    joinedAt: null,
    source: "asm",
  } as const;
  const update = (followers: number) => {
    const fresh = { ...person, followers };
    const page: ExplorePeopleResponse = {
      items: [fresh],
      newJoins: [fresh],
      nextCursor: null,
      partial: false,
      unavailableSources: [],
    };
    client.setQueryData(
      ["explore-people", "viewer", "default", "", "all", false, false],
      {
        pageParams: [null],
        pages: [page],
      }
    );
  };
  let controller: ReturnType<typeof useExplorePeople> | undefined;
  function Probe() {
    const state = useExplorePeople(true);
    useEffect(() => {
      controller = state;
    });
    return null;
  }
  try {
    update(5);
    await act(() =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      )
    );
    await act(async () => {
      controller?.setPreviewPerson(person);
      controller?.setFollowState(person, { followers: 4, isFollowing: false });
      await Bun.sleep(5);
    });
    expect(controller?.people[0]?.following).toBe(false);
    expect(controller?.previewPerson?.followers).toBe(4);
    await act(async () => {
      update(7);
      await Bun.sleep(5);
    });
    for (const entry of [
      controller?.people[0],
      controller?.previewPerson,
      controller?.newJoins[0],
    ]) {
      expect(entry).toMatchObject({ followers: 7, following: true });
    }
  } finally {
    await act(() => root.unmount());
    client.clear();
    await dom.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});

test("People shows Mastodon as a distinct filter and labels a single origin outage", () => {
  const html = renderDirectory({
    partial: true,
    unavailableSources: ["mastodon"],
  });
  expect(html).toContain("Mastodon is temporarily unavailable");
  expect(html).toContain('aria-label="Mastodon"');
  expect(html).not.toContain("Bluesky is temporarily unavailable");
});

test("People keeps networks available when the extra mobile filters are closed", () => {
  const html = renderDirectory({});
  expect(html).toContain('aria-label="People filters"');
  expect(html).toContain('aria-expanded="false"');
  for (const network of ["All", "asocialmedia", "Bluesky", "Mastodon"]) {
    expect(html).toContain(`aria-label="${network}"`);
  }
  expect(html).toContain(">ASM<");
});
