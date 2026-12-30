import { z } from "zod";

const threadRoster = z.object({
  owner: z.string().min(1),
  version: z.number().int().nonnegative(),
  members: z.array(z.string().min(1)).min(2).max(256),
});

export function readThreadMembership(data: unknown, actor: string) {
  const result = threadRoster.safeParse(data);
  if (!result.success) {
    return null;
  }
  const { members, owner } = result.data;
  if (
    !members.includes(actor) ||
    !members.includes(owner) ||
    new Set(members).size !== members.length
  ) {
    return null;
  }
  return result.data;
}
