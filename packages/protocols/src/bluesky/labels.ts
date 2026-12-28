import { z } from "zod";

import {
  hasRestrictedDiscoveryLabels,
  isExplicitTagOrTopic,
} from "../content-safety";
import type { BlueskyContentLabels } from "../content-safety";
import { isAiDeclarationLabel } from "../post-metadata";

export const labelChoices = ["hide", "warn", "show"] as const;
export const labelGroups = [
  { key: "misleading", title: "Misleading information" },
  { key: "abuse", title: "Harassment and intolerance" },
  { key: "other", title: "Other advisory labels" },
] as const;
export const labelerDid = z
  .string()
  .trim()
  .max(512)
  .regex(/^did:(?:plc|web):[A-Za-z0-9._:%-]+$/u);
export const blueskyLabels = z.object({
  misleading: z.enum(labelChoices).optional(),
  abuse: z.enum(labelChoices).optional(),
  other: z.enum(labelChoices).optional(),
  labelers: z
    .array(z.object({ did: labelerDid, visibility: z.enum(labelChoices) }))
    .max(8)
    .optional(),
});

export type BlueskyLabels = z.infer<typeof blueskyLabels>;
export function readsAdvisories(settings?: BlueskyLabels) {
  return Boolean(
    settings &&
    (labelGroups.some(({ key }) => (settings[key] ?? "hide") !== "hide") ||
      settings.labelers?.some((labeler) => labeler.visibility !== "hide"))
  );
}

export function isAdvisory(value: string) {
  return (
    Boolean(value) &&
    !value.startsWith("!") &&
    !isAiDeclarationLabel(value) &&
    !hasRestrictedDiscoveryLabels({ labels: [value] }) &&
    !isExplicitTagOrTopic(value)
  );
}

function category(value: string) {
  if (
    [
      "misleading",
      "misinformation",
      "misleading-content",
      "misleading-identity",
      "impersonation",
    ].includes(value)
  ) {
    return "misleading";
  }
  if (
    [
      "harassment",
      "hate",
      "intolerance",
      "hate-group",
      "abusive",
      "bullying",
    ].includes(value)
  ) {
    return "abuse";
  }
  return "other";
}

export function blueskyLabelDecision(
  post: BlueskyContentLabels,
  settings?: BlueskyLabels
) {
  const warned = new Set<string>();
  let current: BlueskyContentLabels | undefined = post;
  const visited = new Set<BlueskyContentLabels>();
  while (current && !visited.has(current)) {
    visited.add(current);
    if (hasRestrictedDiscoveryLabels(current)) {
      return { visibility: "hide" as const, labels: [] };
    }
    // Keep actor, post, and self labels separate. One labeler cannot override another source's decision.
    for (const subject of [
      current,
      current.author,
      { labels: current.selfLabels, labelSources: undefined },
    ]) {
      for (const value of subject?.labels ?? []) {
        if (value.startsWith("!")) {
          return { visibility: "hide" as const, labels: [] };
        }
        if (!isAdvisory(value)) {
          continue;
        }
        const sources = subject?.labelSources?.filter(
          (source) => source.value === value
        );
        const fallback = settings?.[category(value)] ?? "hide";
        const choices = sources?.length
          ? sources.map(
              ({ did }) =>
                settings?.labelers?.find((labeler) => labeler.did === did)
                  ?.visibility ?? fallback
            )
          : [fallback];
        if (choices.includes("hide")) {
          return { visibility: "hide" as const, labels: [] };
        }
        if (choices.includes("warn")) {
          warned.add(value);
        }
      }
    }
    current = current.quote;
  }
  return {
    visibility: warned.size ? ("warn" as const) : ("show" as const),
    labels: [...warned],
  };
}
