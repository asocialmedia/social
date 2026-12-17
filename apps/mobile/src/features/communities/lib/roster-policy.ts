export const topMembersQuery = { limit: 13, sort: "aura" } as const;

export function topMembers<T extends { role: string; status: string }>(
  members: readonly T[]
) {
  return members
    .filter((member) => member.role !== "OWNER" && member.status === "ACTIVE")
    .slice(0, topMembersQuery.limit - 1);
}

export function rosterQuery(canModerate: boolean) {
  return { badged: !canModerate, limit: 50, sort: "role" } as const;
}

// The screen's cached capability is only a hint for the first request.
export async function loadCurrentRoster<T extends { canModerate: boolean }>(
  hint: boolean,
  read: (query: ReturnType<typeof rosterQuery>) => Promise<T | null>
) {
  const roster = await read(rosterQuery(hint));
  if (roster && roster.canModerate !== hint) {
    return read(rosterQuery(roster.canModerate));
  }
  return roster;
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

export function chatRosterAccess(
  type: string,
  membership: { role: string; status: string } | null
) {
  const active = membership?.status === "ACTIVE";
  return {
    visible: type !== "PRIVATE" || active,
    canModerate:
      active &&
      (membership.role === "OWNER" || membership.role === "MODERATOR"),
  };
}

export type AssignableRole = ReturnType<typeof rosterActions>[number]["role"];

export function selectedRosterAction(
  actor: string | undefined,
  target: string,
  self: boolean,
  selected: AssignableRole | null
) {
  return rosterActions(actor, target, self).find(
    (action) => action.role === selected
  );
}
