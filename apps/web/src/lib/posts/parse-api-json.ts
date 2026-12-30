// Only visit the newly allocated JSON tree. Protocol dates are wire strings
// throughout the record, including nested authors and quoted posts.
export function parseApiJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  reviveDates(parsed);
  return parsed;
}

function reviveDates(value: unknown): void {
  if (!value || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      reviveDates(item);
    }
    return;
  }
  const record = value as Record<string, unknown>;
  if (record.source === "bluesky" || record.source === "mastodon") {
    return;
  }
  for (const key of Object.keys(record)) {
    const item = record[key];
    if (typeof item === "string" && key.endsWith("At")) {
      const timestamp = Date.parse(item);
      if (Number.isFinite(timestamp)) {
        record[key] = new Date(timestamp);
      }
    } else if (item && typeof item === "object") {
      reviveDates(item);
    }
  }
}
