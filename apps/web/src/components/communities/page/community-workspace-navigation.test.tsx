import { expect, test } from "bun:test";

import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  communitySectionScope,
  useCommunitySectionStore,
} from "@/store/community-section-store";

import CommunityConversationHeader from "./community-conversation-header";
import CommunitySectionNav from "./community-section-nav";
import CommunityWorkspaceNavigation from "./community-workspace-navigation";

const common = {
  accentColor: "forest",
  avatarUrl: null,
  communityName: "The Open Table",
  slug: "table",
};

test("the collapsed rail links Posts and the current chat without mounting channels", () => {
  const html = renderToStaticMarkup(
    <CommunityWorkspaceNavigation
      {...common}
      active="chat"
      channelId="general"
      desktop
      navigation={<div>Channel contents</div>}
      open={false}
      onOpenChange={() => {}}
      triggerRef={createRef()}
    />
  );
  expect(html).toContain('href="/a/table"');
  expect(html).toContain('href="/a/table/chat/general"');
  expect(html).toMatch(
    /aria-label="Expand community sidebar"[^>]*icon-btn-inset/
  );
  expect(html).toContain('aria-label="Show community channels"');
  expect(html).toContain("transition-[width]");
  expect(html).toContain("motion-reduce:transition-none");
  expect(html).toContain("pill-3d-hover");
  expect(html).toContain("pill-nav-active");
  expect(html).toMatch(
    /aria-current="page"[^>]*class="[^"]*rounded-full[^"]*"/
  );
  expect(html.match(/fill-current/g)).toHaveLength(1);
  expect(html).not.toContain("Channel contents");
});

test("expanded navigation presents feed views and channels without duplicating sort controls", () => {
  const scope = communitySectionScope(undefined, common.slug);
  const { locations, remember } = useCommunitySectionStore.getState();
  remember(scope, { chatHref: "/a/table/chat/announcements" });
  try {
    const html = renderToStaticMarkup(
      <CommunityWorkspaceNavigation
        {...common}
        active="posts"
        desktop
        navigation={<div>Channel contents</div>}
        open
        onOpenChange={() => {}}
        triggerRef={createRef()}
      />
    );
    expect(html).toMatch(
      /aria-label="Collapse community sidebar"[^>]*icon-btn-inset/
    );
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('aria-label="The Open Table feed views"');
    expect(html).toContain("All posts");
    expect(html).toContain("Images");
    expect(html).toContain("Videos");
    expect(html).toContain("Links");
    expect(html).not.toContain("Sort posts");
    expect(html).not.toContain("segmented-3d");
    expect(html).toContain("a/table");
    expect(html).toContain("Channel contents");
    expect(html).toContain("w-64");
  } finally {
    useCommunitySectionStore.setState({ locations });
  }
});

test("chat header keeps thread back navigation, the sidebar toggle and the details sidebar toggle", () => {
  const html = renderToStaticMarkup(
    <CommunityConversationHeader
      {...common}
      onTools={() => {}}
      toolsOpen={false}
      browseButtonRef={createRef()}
      channelId="general"
      channelName="Studio"
      channelsOpen={false}
      onBrowse={() => {}}
      reconnecting={false}
      thread
    />
  );
  expect(html).toContain('aria-label="Back to channel"');
  expect(html).toContain("line-clamp-2");
  expect(html.match(/icon-btn-inset/g)).toHaveLength(2);
  expect(html.match(/icon-btn-3d/g)).toHaveLength(1);
  expect(html).toContain('href="/a/table/chat/general"');
  expect(html).toContain('aria-label="Toggle community sidebar"');
  expect(html).toContain('aria-controls="community-workspace-navigation"');
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain('aria-label="Conversation details and tools"');
  expect(html).toContain('aria-controls="community-chat-details"');
  expect(html).not.toContain('aria-label="table community sections"');
});

test("feed view links preserve active sort and drop stale pagination cursors", () => {
  const html = renderToStaticMarkup(
    <CommunityWorkspaceNavigation
      {...common}
      active="posts"
      desktop
      globalChatHref="/a/table/chat/general"
      navigation={<h2>Channels</h2>}
      onOpenChange={() => {}}
      open
      postsSearchParams="type=images&sort=top&cursor=old"
      triggerRef={createRef()}
    />
  );
  const feedNav = html.match(
    /<nav aria-label="The Open Table feed views"[\s\S]+?<\/nav>/
  )?.[0];
  expect(feedNav).toContain('href="/a/table?sort=top"');
  expect(feedNav).toMatch(
    /aria-current="page"[^>]*href="\/a\/table\?type=images&amp;sort=top"/
  );
  expect(feedNav).toContain('href="/a/table?type=videos&amp;sort=top"');
  expect(feedNav).toContain('href="/a/table?type=links&amp;sort=top"');
  expect(feedNav).not.toContain("cursor=");
  expect(feedNav).not.toContain("Channels");
});

test("Posts exposes its drawer without duplicating Dens", () => {
  const html = renderToStaticMarkup(
    <CommunitySectionNav
      accentColor="forest"
      slug="table"
      navigationOpen={false}
      onOpenNavigation={() => {}}
      navigationTriggerRef={createRef()}
    />
  );
  expect(html).toContain('aria-label="Open community sidebar"');
  expect(html).toContain("icon-btn-inset");
  expect(html).toContain("size-9");
  expect(html).toContain("top-3");
  expect(html).toMatch(/<svg[^>]*class="[^"]*size-4/);
  expect(html).not.toContain('href="/a/table/chat"');
  expect(html).not.toContain('href="/a/table"');
  expect(html).not.toContain('aria-label="Open community Dens"');
  expect(html).not.toContain(">Chat<");
});

test("compact Posts identity shares its section bar with the sidebar trigger", () => {
  const html = renderToStaticMarkup(
    <CommunitySectionNav
      accentColor="forest"
      slug="table"
      compact
      identity={<span aria-hidden="true">The Open Table · a/table</span>}
      navigationOpen
      onOpenNavigation={() => {}}
      navigationTriggerRef={createRef()}
    />
  );
  expect(html).toContain("The Open Table · a/table");
  expect(html).toContain("icon-btn-inset");
  expect(html).toContain("bottom-1.5");
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('aria-controls="community-workspace-navigation"');
  expect(html).not.toContain('href="/a/table"');
  expect(html).not.toContain('href="/a/table/chat"');
  expect(html.match(/<nav\b/g)).toHaveLength(1);
});
