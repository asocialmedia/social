import { z } from "zod";

const birthday = z.iso.date().refine((value) => value >= "1900-01-01");
const record = z.object({
  date: birthday,
  edits: z.number().int().min(0).max(2),
});
export type AgeRecord = z.infer<typeof record>;

export function readAge(raw: unknown) {
  return z.object({ privateBirthday: record }).safeParse(raw).data
    ?.privateBirthday;
}

export function adult(
  age?: AgeRecord,
  today = new Date().toISOString().slice(0, 10)
) {
  if (!age) {
    return false;
  }
  const anniversary =
    String(Number(age.date.slice(0, 4)) + 18) + age.date.slice(4);
  return anniversary <= today;
}

export function correctBirthday(
  previous: AgeRecord | undefined,
  date: string,
  today = new Date().toISOString().slice(0, 10)
): AgeRecord | null {
  if (!birthday.safeParse(date).success || date > today) {
    return null;
  }
  if (previous?.date === date) {
    return previous;
  }
  const next = { date, edits: previous ? previous.edits + 1 : 0 };
  if (
    next.edits > 2 ||
    (previous && !adult(previous, today) && adult(next, today))
  ) {
    return null;
  }
  return next;
}
