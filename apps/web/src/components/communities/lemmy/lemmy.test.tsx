import { expect, test } from "bun:test";

import { filterLemmyDirectory, lemmyPath } from "@asm/protocols/contracts";
import type { LemmyCommunity, LemmyPost } from "@asm/protocols/contracts";
import { lemmyIconPath } from "@asm/ui/lib/lemmy-icon";
import { renderToStaticMarkup } from "react-dom/server";

import { LemmyCommunityCard } from "./community";
import { LemmyPostCard, LemmyThread, MatureNotice } from "./content";
import { communityRows } from "./directory";

const community: LemmyCommunity = {
  activeMonthly: 67,
  banner: "/api/media/lemmy?key=banner",
  category: "science-tech",
  description: "Computers and code",
  handle: "!computers@piefed.social",
  icon: "/api/media/lemmy?key=icon",
  id: "https://piefed.social/c/computers",
  nsfw: false,
  posts: 512,
  ref: "remote_1",
  subscribers: 325,
  title: "Technology",
};

const post: LemmyPost = {
  author: "@lin@example.org",
  body: "**Hello** <ScRiPt defer>bad</script> [news](https://example.org/story)",
  comments: 2,
  id: "https://piefed.social/post/1",
  image: "/api/media/lemmy?key=preview",
  linkDescription: "Read the latest",
  linkTitle: "Chip news",
  nsfw: false,
  published: "2026-12-18T12:00:00Z",
  ref: "remote_post",
  score: 14,
  title: "Chipmakers",
  url: "https://example.org/chips",
};

test("directory filters by ASM category, title or fully qualified handle, preserving both source orders", () => {
  const second = {
    ...community,
    id: "https://other.org/c/music",
    category: "music",
    title: "Music",
    handle: "!music@other.org",
  };
  const items = [community, second];
  expect(filterLemmyDirectory(items, "all", "pIeFeD")).toEqual([community]);
  expect(filterLemmyDirectory(items, "music", "TECH")).toEqual([]);
  expect(filterLemmyDirectory(items, "science-tech", "TECH")).toEqual([
    community,
  ]);
  const first = communityRows(["local"], items, true);
  expect(first).toHaveLength(2);
  expect(
    communityRows(["local", "another"], items).slice(0, first.length)
  ).toEqual(first);
  expect(communityRows(["local"], items)).toEqual([
    { community: "local", source: "ASM" },
    { community, source: "Lemmy" },
    { community: second, source: "Lemmy" },
  ]);
  expect(communityRows(["local"], [])).toEqual([
    { community: "local", source: "ASM" },
  ]);
});

test("a federated card keeps its provenance, proxies and distinct subscriber count", () => {
  const html = renderToStaticMarkup(
    <LemmyCommunityCard community={community} />
  );
  expect(html).toContain('href="/communities/lemmy?community=remote_1"');
  expect(html).toContain(lemmyIconPath);
  expect(html).toContain('fill="white"');
  expect(html).toContain("Lemmy");
  expect(html).not.toContain("Read only");
  expect(html).toContain(community.handle);
  expect(html).toContain("325</span>");
  expect(html).toContain("subscribers");
  expect(html).toContain(community.banner);
  expect(html).toContain(community.icon);
  expect(html).not.toMatch(/aura|members|<button/iu);
  expect(lemmyPath("post", "a&community=b")).toBe(
    "/communities/lemmy?post=a%26community%3Db"
  );
});

test("remote images, unsafe links and mature previews cannot leak through cards", () => {
  const html = renderToStaticMarkup(
    <>
      <LemmyCommunityCard
        community={{
          ...community,
          banner: "//tracker.org/a",
          icon: "https://tracker.org/b",
        }}
      />
      <LemmyCommunityCard community={{ ...community, nsfw: true }} />
      <LemmyPostCard
        post={{
          ...post,
          image: "https://tracker.org/post",
          url: "http://tracker.org/pixel",
        }}
      />
      <MatureNotice mature>
        <LemmyPostCard post={post} />
      </MatureNotice>
    </>
  );
  expect(html).toContain("Show content");
  expect(html).not.toMatch(/tracker\.org|javascript:|\/api\/media\//u);
  expect(html).toContain('href="/communities/lemmy?post=remote_post"');
});

test("discussion renders nested text, safe Markdown and a partial result without a write control", () => {
  const html = renderToStaticMarkup(
    <LemmyThread
      discussion={{
        comments: [
          {
            ...post,
            id: "root",
            body: "[bait](javascript:alert) ![alt](https://tracker.org/pixel)",
            depth: 0,
          },
          { ...post, id: "reply", body: "Your suggestion works", depth: 1 },
        ],
        community,
        partial: true,
        post,
      }}
      retry={() => {}}
    />
  );
  expect(html).toContain('href="https://example.org/story"');
  expect(html).toContain("noopener noreferrer nofollow ugc");
  expect(html).toContain("&lt;ScRiPt defer&gt;bad&lt;/script&gt;");
  expect(html).toContain("Chip news");
  expect(html).toContain("Only part of this discussion");
  expect(html).toContain("Reply level 1");
  expect(html).toContain("group/eddie");
  expect(html).toContain('aria-label="Replies on Lemmy"');
  expect(html).not.toMatch(
    /<script\b|tracker\.org|javascript:|<textarea|<form/iu
  );
});

test("the community header owns the source badge and post titles stay plain", () => {
  const html = renderToStaticMarkup(<LemmyPostCard post={post} />);
  expect(html).not.toContain("group-hover/title:underline");
  expect(html).not.toContain(lemmyIconPath);
  expect(html).toContain("no-underline");
});

test("post actions keep compact counts, a named source link and no duplicate discussion link", () => {
  const card = renderToStaticMarkup(<LemmyPostCard post={post} />);
  expect(card).toContain('title="14 points"');
  expect(card).toContain('aria-label="Lemmy score, 14 points"');
  expect(card).toContain("btn-3d-gray");
  expect(card).toContain('aria-label="2 comments"');
  expect(card).toContain('aria-label="Open on piefed.social"');
  expect(card).toContain('href="https://piefed.social/post/1"');
  expect(card).not.toContain("Post on asocialmedia");
  expect(card).toContain('aria-label="Share"');
  expect(
    renderToStaticMarkup(<LemmyPostCard post={post} matureCommunity />)
  ).not.toContain('aria-label="Share"');
  const detail = renderToStaticMarkup(
    <LemmyPostCard detail post={{ ...post, score: -2 }} />
  );
  expect(detail).toContain('title="-2 points"');
  expect(detail).not.toContain('aria-label="2 comments"');
  expect(detail).toContain('aria-label="Open on piefed.social"');
  for (const html of [card, detail]) {
    expect(html).toMatch(
      /<header\b.*?<\/time>.*?aria-label="Sign in to bookmark".*?<\/header>/u
    );
    expect(html.match(/Sign in to bookmark/gu)).toHaveLength(1);
  }
});
