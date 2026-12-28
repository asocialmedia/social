export const COMMUNITY_ACCESS_OPTIONS = [
  { value: "PUBLIC", label: "Public", detail: "Anyone can read and join." },
  {
    value: "RESTRICTED",
    label: "Restricted",
    detail: "Anyone can read. Staff approve new members.",
  },
  {
    value: "PRIVATE",
    label: "Private",
    detail: "Only members can read. Anyone can request access.",
  },
  {
    value: "INVITE",
    label: "Invite only",
    detail: "Only members can read. New members need an invitation.",
  },
] as const;

export function splitCommunityRules(text: string) {
  return [
    ...new Set(
      text
        .split("\n")
        .map((rule) => rule.trim())
        .filter(Boolean)
    ),
  ];
}
