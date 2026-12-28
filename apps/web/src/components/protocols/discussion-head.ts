import type { ExternalCommentPage } from "@asm/protocols/discovery";
import type { InfiniteData } from "@tanstack/react-query";

export function refreshDiscussionHead(
  comments: ExternalCommentPage,
  federated: boolean
) {
  return (
    current?: InfiniteData<ExternalCommentPage>
  ): InfiniteData<ExternalCommentPage> => {
    if (!current) {
      return { pageParams: [null], pages: [comments] };
    }
    // maxPages can evict the head while a reader is deep in the thread.
    if (!federated || current.pageParams[0] !== null) {
      return current;
    }
    return { ...current, pages: [comments, ...current.pages.slice(1)] };
  };
}
