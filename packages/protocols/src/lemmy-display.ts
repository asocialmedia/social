import { lemmyMarkdown } from "./lemmy";
import type { LemmyComment, LemmyCommunity } from "./lemmy";

export interface LemmyReplyNode {
  comment: LemmyComment;
  replies: LemmyReplyNode[];
}

// The API emits a bounded preorder traversal. Preserve sibling order and
// reject missing parents rather than reattaching their replies to another row.
export function lemmyReplyTree(comments: readonly LemmyComment[]) {
  const roots: LemmyReplyNode[] = [];
  const branch: LemmyReplyNode[] = [];
  for (const comment of comments.slice(0, 50)) {
    const { depth } = comment;
    if (
      !Number.isInteger(depth) ||
      depth < 0 ||
      depth > 5 ||
      depth > branch.length
    ) {
      continue;
    }
    branch.length = depth;
    const node: LemmyReplyNode = { comment, replies: [] };
    (branch.at(-1)?.replies ?? roots).push(node);
    branch.push(node);
  }
  return roots;
}

// Lemmy provides a single Markdown sidebar. Only split an explicit rules section.
const rulesTitle =
  /^(?:(?:community|our|posting|server)\s+)?(?:rules|guidelines):?(?:\s+\([^)]*\))?$/iu;
const divider = /^(?:-{3,}|_{3,}|\*{3,})$/u;
const anotherSection =
  /^(?:(?:related|partnered|sister|other|similar) communities|(?:civic |useful )?links|resources|moderators|approved bots):?$/iu;
const listItem = /^(?:\d{1,3}[.)]|[-*+])\s+/u;

export function splitLemmySidebar(description: string) {
  const lines = description
    .slice(0, 12_000)
    .replaceAll(/\r\n?/gu, "\n")
    .split("\n");
  const heading = lines.findIndex((line) =>
    rulesTitle.test(line.replaceAll(/[#*_]/gu, "").trim())
  );
  const unchanged = { about: lines.join("\n").trim(), rules: [] as string[] };
  if (heading === -1) {
    return unchanged;
  }

  const rules: string[] = [];
  let current: string[] = [];
  let inSpoiler = false;
  let end = heading + 1;
  function finishRule() {
    const text = current.join("\n").trim();
    if (text) {
      if (rules.length < 40) {
        rules.push(text);
      } else {
        rules[39] += `\n${text}`;
      }
    }
    current = [];
  }

  for (; end < lines.length; end += 1) {
    const line = lines[end] ?? "";
    const text = line.trim();
    if (divider.test(text)) {
      continue;
    }
    if (
      !inSpoiler &&
      rules.length &&
      !current.length &&
      text &&
      !text.startsWith(":::")
    ) {
      break;
    }
    if (/^:::\s*spoiler\b/iu.test(text)) {
      finishRule();
      current.push(
        text.replace(/^:::\s*spoiler\s*/iu, "").replace(listItem, "")
      );
      inSpoiler = true;
    } else if (inSpoiler && text === ":::") {
      finishRule();
      inSpoiler = false;
    } else if (
      !inSpoiler &&
      (/^#{1,6}(?:\s|$)/u.test(text) ||
        anotherSection.test(text.replaceAll(/[*_]/gu, "")))
    ) {
      break;
    } else if (!inSpoiler && listItem.test(line)) {
      finishRule();
      current.push(line.replace(listItem, ""));
    } else if (text || current.length) {
      current.push(line);
    }
  }
  finishRule();
  if (!rules.length) {
    return unchanged;
  }
  const about = [...lines.slice(0, heading), ...lines.slice(end)]
    .filter((line) => !divider.test(line.trim()) && !/^#+$/u.test(line.trim()))
    .join("\n")
    .replaceAll(/\n(?:[ \t]*\n){2,}/gu, "\n\n")
    .trim();
  return { about, rules };
}

// Only offer pages with a known cursor. Lemmy does not supply a total.
export function lemmyPageNumbers(current: number, lastKnown: number) {
  const start = Math.max(1, Math.min(current - 2, lastKnown - 4));
  return Array.from({ length: Math.min(5, lastKnown) }, (_, i) => start + i);
}

// The caller supplies the same viewer-filtered community list as the directory.
export function lemmyDiscoverySections(communities: readonly LemmyCommunity[]) {
  const unique = [
    ...new Map(communities.map((item) => [item.id, item])).values(),
  ];
  function rankedBy(metric: "subscribers" | "activeMonthly") {
    const ranked = unique.filter((item) => item[metric] > 0);
    ranked.sort((a, b) => b[metric] - a[metric] || a.id.localeCompare(b.id));
    return ranked.slice(0, 12);
  }
  return {
    popular: rankedBy("subscribers"),
    active: rankedBy("activeMonthly"),
  };
}

export interface LemmyCommentPreview {
  postId: string;
  nsfw: boolean;
  comments: LemmyComment[];
}

// Rank only the adapter's visible roots. Never turn a reply into a standalone quote.
export function lemmyTopComments(comments: readonly LemmyComment[]) {
  const roots = comments.filter(
    (comment) => comment.depth === 0 && comment.body.trim()
  );
  roots.sort((left, right) => right.score - left.score);
  return roots.slice(0, 2).map((comment) => {
    const text = lemmyMarkdown(comment.body)
      .map((span) => span.text)
      .join("")
      .replaceAll(/\s+/gu, " ")
      .trim();
    const characters = [...text];
    const body =
      characters.length > 240 ? `${characters.slice(0, 239).join("")}…` : text;
    return { ...comment, body };
  });
}

// Match ASM's category metric while keeping upstream totals separate.
// A group federated to both seeds contributes its posts just once.
export function lemmyActiveCategory(
  communities: readonly LemmyCommunity[],
  categories: readonly { key: string; label: string }[]
) {
  const totals = new Map<string, number>();
  const seen = new Set<string>();
  for (const community of communities) {
    if (!seen.has(community.id)) {
      seen.add(community.id);
      totals.set(
        community.category,
        (totals.get(community.category) ?? 0) + community.posts
      );
    }
  }
  let best: { key: string; label: string; count: number } | null = null;
  for (const { key, label } of categories) {
    const count = totals.get(key) ?? 0;
    if (count > (best?.count ?? 0)) {
      best = { key, label, count };
    }
  }
  return best;
}
