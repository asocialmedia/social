// Rendering tests for ConversationList collapsible sidebar states.
//
// Checks that the expanded sidebar displays the full search bar, new den button,
// and collapse trigger, while the collapsed state displays the rail expand trigger,
// collapsed search icon, and hides the new den button.

import { describe, expect, mock, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";

import { ConversationList } from "./conversation-list";
import { MessageIdentityProvider } from "./message-identity-provider";

mock.module("next/navigation", () => ({
  usePathname: () => "/messages",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderList(props: {
  activeConversationId?: string;
  isCollapsed?: boolean;
  layout: "full" | "hidden" | "rail";
  listError?: boolean;
}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        enabled: false,
        retry: false,
      },
    },
  });
  if (props.activeConversationId) {
    queryClient.setQueryData(["message-conversations", undefined], {
      items: ["ada", "leo"].map((id) => ({
        conversation: {
          id,
          members: [
            { user: { id, username: id, displayName: id }, userId: id },
          ],
          type: "DM",
        },
        lastMessage: null,
        unreadCount: 0,
      })),
    });
  }
  if (props.listError) {
    queryClient
      .getQueryCache()
      .build(queryClient, {
        queryKey: ["message-conversations", undefined],
      })
      .setState({
        error: new Error("Unavailable"),
        fetchStatus: "idle",
        status: "error",
      });
  }
  queryClient.setQueryData(
    ["messages-presence", undefined],
    [
      {
        avatarUrl: null,
        displayName: "Ada",
        id: "ada",
        isFollowing: true,
        status: "online",
        username: "ada",
      },
    ]
  );

  return renderToString(
    <QueryClientProvider client={queryClient}>
      <MessageIdentityProvider>
        <ConversationList
          activeConversationId={props.activeConversationId ?? null}
          isCollapsed={props.isCollapsed}
          layout={props.layout}
          onSelect={() => {}}
          onSelectMessage={() => {}}
          onToggleCollapse={() => {}}
        />
      </MessageIdentityProvider>
    </QueryClientProvider>
  );
}

describe("ConversationList collapsible sidebar", () => {
  test("the list and rail mark only the current conversation", () => {
    for (const isCollapsed of [true, false]) {
      const html = renderList({
        activeConversationId: "ada",
        isCollapsed,
        layout: isCollapsed ? "rail" : "full",
      });
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
      expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*pill-3d-hover/);
      expect(html).toContain("leo");
    }
  });
  test("shows one illustrated error instead of a false empty conversation list", () => {
    const html = renderList({ layout: "full", listError: true });
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain("connect to Messages");
    expect(html).toContain("Try again");
    expect(html).not.toContain("No conversations yet");
    expect(html).toContain("size-36");
  });
  test("expanded state renders full search bar, new den button, and collapse trigger", () => {
    const html = renderList({ isCollapsed: false, layout: "full" });

    // Header has "Messages" title and collapse trigger
    expect(html).toContain("Messages");
    expect(html).toMatch(/aria-label="Collapse sidebar"[^>]*icon-btn-inset/);

    // Search bar is full with input placeholder
    expect(html).toContain('placeholder="Search…"');
    expect(html).toContain("premium-input");
    expect(html).toContain("h-11");
    expect(html).toContain('aria-label="Search profiles and messages"');
    expect(html).not.toContain('aria-label="Search messages or people"');

    // New den and Join den buttons are visible
    expect(html).toContain('aria-label="New den"');
    expect(html).toContain('aria-label="Join a den"');

    // Message filters remain available without a Messages / People mode switch.
    expect(html).toContain('aria-label="Filter conversations"');
    expect(html).not.toContain('value="people"');
    expect(html).toContain("All");
    expect(html).toContain("Dens");
    expect(html).toContain("DMs");
    expect(html).toContain('aria-label="Online people you follow"');
    expect(html.indexOf('aria-label="Online people you follow"')).toBeLessThan(
      html.indexOf('aria-label="Filter conversations"')
    );
  });

  test("collapsed state renders expand trigger, collapsed search button, and hides new den button and tabs", () => {
    const html = renderList({ isCollapsed: true, layout: "rail" });

    // Header has expand trigger, no visible Messages title
    expect(html).toMatch(/aria-label="Expand sidebar"[^>]*icon-btn-inset/);
    expect(html).not.toContain('aria-label="Collapse sidebar"');

    // Search bar is collapsed into an icon button
    expect(html).toContain('aria-label="Search profiles and messages"');
    expect(html).not.toContain('placeholder="Search…"');

    // New den and Join den buttons are hidden
    expect(html).not.toContain('aria-label="New den"');
    expect(html).not.toContain('aria-label="Join a den"');

    // Tabs are hidden
    expect(html).not.toContain('aria-label="Filter conversations"');
    expect(html).not.toContain('aria-label="Online people you follow"');
  });

  test("hidden layout renders nothing", () => {
    const html = renderList({ layout: "hidden" });
    expect(html).toBe("");
  });

  test("keeps the online strip on the list screen rather than an open conversation", () => {
    const html = renderList({
      activeConversationId: "conversation-1",
      layout: "full",
    });
    expect(html).not.toContain('aria-label="Online people you follow"');
  });
});
