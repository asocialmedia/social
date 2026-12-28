import type { ExternalPost } from "@asm/protocols/contracts";

type Source = ExternalPost["source"];
type Candidate = Pick<ExternalPost, "source" | "createdAt">;

export function externalServingReports<Post extends Candidate>(input: {
  selection: Source | "all";
  eligible: readonly Post[];
  safe: readonly Post[];
  delivered: readonly Post[];
  blueskyReason?: string;
  matches?: (post: Post) => boolean;
}) {
  const sources: Source[] =
    input.selection === "all" ? ["bluesky", "mastodon"] : [input.selection];
  return sources.map((source) => {
    const belongs = (post: Post) => post.source === source;
    const eligible = input.eligible.filter(belongs).length;
    const withheld = eligible - input.safe.filter(belongs).length;
    const delivered = input.delivered.filter(belongs);
    let reason = source === "bluesky" ? input.blueskyReason : undefined;
    if (!reason && withheld > 0) {
      reason = "safety_pending_or_restricted";
    } else if (!reason && !delivered.length) {
      reason = "no_eligible_matches";
    }
    return {
      eligible,
      items: delivered.length,
      matches: input.matches
        ? delivered.filter(input.matches).length
        : undefined,
      newestAt: Math.max(
        0,
        ...delivered.map((post) => Date.parse(post.createdAt) || 0)
      ),
      reason,
      source,
      withheld,
    };
  });
}
