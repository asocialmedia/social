import type { ExternalPost } from "@asm/protocols/contracts";

import { useConnectivity } from "@/lib/network/connectivity";

import { useExternalDiscussion } from "../state/use-external-discussion";
import { ExternalDiscussion } from "./external-discussion";
import { PostReadNotice } from "./post-read-notice";

// Mount only for an expanded card or open Gust sheet. Closed feed rows
// never subscribe to a discussion or start a request for replies.
export function ExternalPostDiscussion({
  post,
  variant,
}: {
  post: Pick<ExternalPost, "asm" | "id">;
  variant: "feed" | "reels";
}) {
  const offline = useConnectivity((state) => state.offline);
  const discussion = useExternalDiscussion(post.id, !offline);
  if (offline && !discussion.comments.length) {
    return (
      <PostReadNotice
        title="Discussion unavailable offline"
        description="Replies will load when you’re back online."
      />
    );
  }
  return (
    <ExternalDiscussion
      asm={post.asm}
      partial={discussion.partial}
      comments={discussion.comments}
      onVoteConfirmed={discussion.handleVoteConfirmed}
      hasMore={discussion.hasMore}
      loadingMore={discussion.loadingMore}
      onChanged={() => discussion.reload()}
      onLoadMore={() => {
        void discussion.loadMore();
      }}
      onRetry={() => discussion.retry()}
      status={discussion.status}
      uri={post.id}
      variant={variant}
    />
  );
}
