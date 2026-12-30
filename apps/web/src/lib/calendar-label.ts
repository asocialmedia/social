// The app uses a fixed set of English labels in the viewer's local time zone.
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

export function calendarLabel(
  date: Date,
  pattern:
    | "MMM d"
    | "MMM d, yyyy"
    | "MMMM d, yyyy"
    | "MMM yyyy"
    | "MMMM yyyy"
    | "d MMM yyyy"
    | "h:mm a"
) {
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Invalid time value");
  }
  if (pattern === "h:mm a") {
    const hour = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
  }
  const month = months[date.getMonth()];
  const short = month.slice(0, 3);
  const day = date.getDate();
  const year = date.getFullYear();
  const eraYear = String(year > 0 ? year : 1 - year).padStart(4, "0");
  switch (pattern) {
    case "MMM d": {
      return `${short} ${day}`;
    }
    case "MMM d, yyyy": {
      return `${short} ${day}, ${eraYear}`;
    }
    case "MMMM d, yyyy": {
      return `${month} ${day}, ${eraYear}`;
    }
    case "d MMM yyyy": {
      return `${day} ${short} ${eraYear}`;
    }
    case "MMMM yyyy": {
      return `${month} ${eraYear}`;
    }
    case "MMM yyyy": {
      return `${short} ${eraYear}`;
    }
    default: {
      throw new RangeError("Unsupported date pattern");
    }
  }
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function messageDay(date: Date, now: Date) {
  if (sameDay(date, now)) {
    return "Today";
  }
  // Calendar subtraction also covers short and long daylight saving days.
  const previous = new Date(now);
  previous.setDate(previous.getDate() - 1);
  if (sameDay(date, previous)) {
    return "Yesterday";
  }
  return calendarLabel(
    date,
    date.getFullYear() === now.getFullYear() ? "MMM d" : "MMM d, yyyy"
  );
}
