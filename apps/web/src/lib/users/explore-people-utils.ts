import type { ExternalAuthor } from "@asm/protocols/contracts";

import {
  blueskyMediaIsExplicit,
  isExplicitTagOrTopic,
} from "@/lib/protocols/content-labels";

export function escapeIlikePattern(value: string): string {
  return `%${value.replaceAll(/[\\%_]/g, "\\$&")}%`;
}

export function isExplicitBlueskyAuthor(author: ExternalAuthor): boolean {
  return (
    author.labels.some((label) => isExplicitTagOrTopic(label)) ||
    isExplicitTagOrTopic(author.handle) ||
    isExplicitTagOrTopic(author.displayName) ||
    Boolean(author.description && isExplicitTagOrTopic(author.description)) ||
    blueskyMediaIsExplicit({ author })
  );
}
