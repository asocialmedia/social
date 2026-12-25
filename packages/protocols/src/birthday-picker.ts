export const birthdayFields = ["month", "day", "year"] as const;
export type BirthdayField = (typeof birthdayFields)[number];
export type BirthdayParts = Record<BirthdayField, string>;
export const emptyBirthday: BirthdayParts = { month: "", day: "", year: "" };
const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function birthdayLabel(field: BirthdayField, value: string) {
  return field === "month"
    ? (months[Number(value) - 1] ?? "")
    : String(Number(value));
}

export function birthdayParts(date: string) {
  return {
    year: date.slice(0, 4),
    month: date.slice(5, 7),
    day: date.slice(8, 10),
  };
}

export function formatBirthday(date: string) {
  const { year, month, day } = birthdayParts(date);
  return `${birthdayLabel("month", month)} ${Number(day)}, ${year}`;
}

export function birthdayPicker(
  parts: BirthdayParts,
  today = new Date().toISOString().slice(0, 10)
) {
  const [currentYear, currentMonth, currentDay] = today.split("-");
  const { year, month, day } = parts;
  const current = year === currentYear;
  const lastMonth = current ? Number(currentMonth) : 12;
  // Until a year is chosen, February allows leap day.
  let lastDay = 31;
  if (current && month === currentMonth) {
    lastDay = Number(currentDay);
  } else if (month) {
    lastDay = new Date(
      Date.UTC(Number(year || 2000), Number(month), 0)
    ).getUTCDate();
  }
  const options = {
    year: Array.from({ length: Number(currentYear) - 1899 }, (_, i) =>
      String(Number(currentYear) - i)
    ),
    month: Array.from({ length: lastMonth }, (_, i) =>
      String(i + 1).padStart(2, "0")
    ),
    day: Array.from({ length: lastDay }, (_, i) =>
      String(i + 1).padStart(2, "0")
    ),
  };
  const date = birthdayFields.every((field) =>
    options[field].includes(parts[field])
  )
    ? `${year}-${month}-${day}`
    : "";
  return { options, date };
}

export function changeBirthday(
  parts: BirthdayParts,
  field: BirthdayField,
  value: string,
  today?: string
) {
  const next = { ...parts, [field]: value };
  const { options } = birthdayPicker(next, today);
  if (!options.month.includes(next.month)) {
    next.month = "";
  }
  if (!options.day.includes(next.day)) {
    next.day = "";
  }
  return next;
}

export function birthdayHint(left?: number) {
  if (left === undefined) {
    return "You can change your birthday twice after saving.";
  }
  if (left === 0) {
    return "You’ve used both changes. Your birthday is locked.";
  }
  return left === 1
    ? "You can change your birthday once more."
    : "You have two birthday changes left.";
}
