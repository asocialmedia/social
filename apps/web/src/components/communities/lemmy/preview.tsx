"use client";

import { lemmyLink } from "@asm/protocols/contracts";
import type { LemmyPost } from "@asm/protocols/contracts";
import { useCommunityImage } from "@asm/ui/hooks/use-community-image";
import Image from "next/image";

import { EmbedCard } from "@/components/posts/embeds/embed-card";
import { lemmyPostImagePath } from "@/components/posts/embeds/embed-utils";

function PostImage({ src, title }: { src: string; title: string }) {
  const image = useCommunityImage(src);
  if (image.failed) {
    return null;
  }
  return (
    <Image
      alt={title}
      className="bg-muted max-h-[60dvh] w-full rounded-xl object-contain"
      height={500}
      onError={image.handleError}
      referrerPolicy="no-referrer"
      src={src}
      unoptimized
      width={800}
    />
  );
}

export function PostPreview({ post }: { post: LemmyPost }) {
  const image = lemmyPostImagePath(post.image, post.ref);
  const url = post.url && lemmyLink(post.url);
  if (!url) {
    return image ? (
      <PostImage key={image} src={image} title={post.title} />
    ) : null;
  }

  // Use only supplied metadata, even for sites with an interactive player.
  return (
    <EmbedCard
      key={image}
      largeMedia
      embed={{
        type: "link",
        url,
        imageUrl: image,
        title: post.linkTitle?.trim() || post.title,
        description: post.linkDescription,
      }}
    />
  );
}
