"use client";

import type { ExternalPost } from "@asm/protocols/contracts";
import { ArrowUpRight } from "lucide-react";

import { useExternalFeedback } from "./use-external-feedback";

export function MastodonPost({ post }: { post: ExternalPost }) {
  const feedback = useExternalFeedback(post);
  return (
    <article
      className="surface-3d mb-3 break-inside-avoid space-y-2 rounded-2xl! p-4 text-sm wrap-anywhere"
      data-source="mastodon"
      data-post-id={post.id}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <a
          className="font-semibold hover:underline"
          href={post.author.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <bdi>{post.author.displayName}</bdi>
        </a>
        <span className="text-muted-foreground text-xs">
          @{post.author.handle}
        </span>
        <time
          className="text-muted-foreground ml-auto text-xs"
          dateTime={post.createdAt}
        >
          {post.createdAt.slice(0, 10)}
        </time>
      </header>
      <p className="leading-relaxed whitespace-pre-wrap" dir="auto">
        {post.text}
      </p>
      <footer className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <a
          className="text-foreground mr-auto inline-flex items-center gap-1 font-medium hover:underline"
          href={post.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          Open on Mastodon <ArrowUpRight aria-hidden size={14} />
        </a>
        <button
          type="button"
          className="hover:text-foreground py-2"
          onClick={() => {
            void feedback("post");
          }}
        >
          Not interested
        </button>
        <button
          type="button"
          className="hover:text-foreground py-2"
          onClick={() => {
            void feedback("author");
          }}
        >
          Mute author
        </button>
      </footer>
    </article>
  );
}
