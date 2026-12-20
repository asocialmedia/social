import { sharedPostLink, sharedPostTarget } from "@asm/messages";
import Link from "next/link";

import { PostEmbed, BlueskyPostEmbed } from "./post-embed";

export function SharedPostText({ content }: { content: string }) {
  const target = sharedPostTarget(content);
  if (target) {
    return (
      <>
        {target.caption.trimEnd() ? (
          <p className="mb-2 break-words whitespace-pre-wrap">
            {target.caption.trimEnd()}
          </p>
        ) : null}
        {target.uri ? (
          <BlueskyPostEmbed uri={target.uri} path={target.path} />
        ) : null}
        {target.postId ? (
          <PostEmbed mine={false} postId={target.postId} />
        ) : null}
      </>
    );
  }
  const link = sharedPostLink(content);
  if (!link) {
    return content;
  }
  return (
    <>
      {link.caption}
      <Link
        href={link.path}
        className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
        title={link.href}
      >
        Open shared post ↗
      </Link>
    </>
  );
}
