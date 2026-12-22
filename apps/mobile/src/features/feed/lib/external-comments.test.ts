import { describe, expect, test } from "bun:test";

import type { ExternalComment } from "@asm/protocols/discovery";

import { buildEddieTree } from "@/features/eddies/lib/eddie-tree";

import {
  EXTERNAL_COMMENT_LIMIT,
  externalCommentsToFeed,
  mergeExternalComments,
} from "./external-comments";

function comment(id: string, content = id): ExternalComment {
  return {
    content,
    createdAt: "2026-10-01T00:00:00.000Z",
    deleted: false,
    id,
    source: "asm",
    user: {
      displayName: "Alice",
      id: "user-1",
      username: "alice",
    },
    userId: "user-1",
  };
}

describe("externalCommentsToFeed", () => {
  test("preserves local eddie aura and the viewer position", () => {
    expect(
      externalCommentsToFeed([{ ...comment("c"), aura: 3, userVote: -1 }])[0]
    ).toMatchObject({ aura: 3, userVote: -1 });
  });
  test("maps comments onto eddie rows with null defaults", () => {
    const [row] = externalCommentsToFeed([comment("c1")]);
    // EddieRow reads the untyped source field to label Bluesky comments.
    expect((row as { source?: string }).source).toBe("asm");
    expect(row).toMatchObject({
      content: "c1",
      createdAt: "2026-10-01T00:00:00.000Z",
      deleted: false,
      id: "c1",
      parentId: null,
      user: {
        avatarUrl: null,
        displayName: "Alice",
        id: "user-1",
        username: "alice",
      },
    });
  });
});

describe("mergeExternalComments", () => {
  test("appends a page and dedupes repeated ids in place", () => {
    const merged = mergeExternalComments(
      [comment("a"), comment("b")],
      [comment("b", "edited"), comment("c")]
    );
    expect(merged.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
    expect(merged[1]?.content).toBe("edited");
  });

  test("keeps only the newest comments past the cap", () => {
    const many = Array.from({ length: EXTERNAL_COMMENT_LIMIT + 5 }, (_, i) =>
      comment(`c${i}`)
    );
    const merged = mergeExternalComments([], many);
    expect(merged).toHaveLength(EXTERNAL_COMMENT_LIMIT);
    expect(merged[0]?.id).toBe("c5");
  });
});

test("upstream comments keep their display handle and stable profile identity", () => {
  const upstream = comment("at://did:plc:author/app.bsky.feed.post/comment");
  upstream.source = "bluesky";
  upstream.user = {
    displayName: "Doremus Jessup",
    handle: "doremusjessup.bsky.social",
    id: "did:plc:author",
    username: "legacy-username",
  };
  const [row] = externalCommentsToFeed([upstream]);
  expect(row?.user?.username).toBe("doremusjessup.bsky.social");
  expect(row?.user?.id).toBe("did:plc:author");
});

test("nests upstream Bluesky replies by real parentId while keeping ASM comments top-level", () => {
  const direct: ExternalComment = {
    ...comment("at://did:plc:a/app.bsky.feed.post/1", "Direct reply"),
    parentId: null,
    source: "bluesky",
  };
  const nested: ExternalComment = {
    ...comment("at://did:plc:b/app.bsky.feed.post/2", "Nested reply"),
    parentId: direct.id,
    source: "bluesky",
  };
  const asm = comment("asm-comment-1", "Local ASM comment");
  const tree = buildEddieTree(externalCommentsToFeed([direct, nested, asm]));
  const bskyRoot = tree.find((node) => node.comment.id === direct.id);
  const asmRoot = tree.find((node) => node.comment.id === asm.id);
  expect(bskyRoot?.children.map((child) => child.comment.id)).toEqual([
    nested.id,
  ]);
  expect(asmRoot?.comment.parentId).toBeNull();
  expect(asmRoot?.children).toEqual([]);
});
