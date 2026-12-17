export function rosterQuery(canModerate: boolean) {
  return { badged: !canModerate, limit: 50, sort: "role" } as const;
}

export function rosterActions(
  actor: string | undefined,
  target: string,
  self: boolean
) {
  if (
    self ||
    target === "OWNER" ||
    (actor !== "OWNER" && actor !== "MODERATOR")
  ) {
    return [];
  }
  const actions: {
    role: "MEMBER" | "MODERATOR" | "PARTICIPANT";
    label: string;
  }[] = [];
  if (actor === "OWNER" && target !== "MODERATOR") {
    actions.push({ role: "MODERATOR", label: "Make moderator" });
  }
  if (
    target === "PARTICIPANT" ||
    (target === "MODERATOR" && actor === "OWNER")
  ) {
    actions.push({ role: "MEMBER", label: "Make member" });
  } else if (target === "MEMBER") {
    actions.push({ role: "PARTICIPANT", label: "Remove member role" });
  }
  return actions;
}
