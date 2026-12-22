import { expect, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { PostEditorResponsePreview } from "./post-editor";

test("the composer identifies the author once, by display name and avatar", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <PostEditorResponsePreview
        onClear={() => {}}
        replyTo={{
          id: "post",
          avatarUrl: "/avatars/default-1.png",
          displayName: "Alice",
          username: "alice.example",
          content: "A post",
        }}
      />
    </QueryClientProvider>
  );
  expect(html).toContain("Responding to");
  expect(html).toContain("Alice");
  expect(html).toContain("default-1.png");
  expect(html).toContain("Cancel response");
  expect(html).not.toContain("Replying to");
  expect(html).not.toContain("@alice.example");
  client.clear();
});
