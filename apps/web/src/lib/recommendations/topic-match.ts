// The topic is literal. Only inspect Unicode word boundaries at actual matches.
// Slicing two UTF-16 units on each side preserves astral letters and numbers.
const wordBefore = /[\p{L}\p{N}_]$/u;
const wordAfter = /^[\p{L}\p{N}_]/u;

export function containsTopic(text: string, topic: string): boolean {
  if (!topic) {
    return false;
  }
  let start = text.indexOf(topic);
  while (start !== -1) {
    const end = start + topic.length;
    if (
      !wordBefore.test(text.slice(Math.max(0, start - 2), start)) &&
      !wordAfter.test(text.slice(end, end + 2))
    ) {
      return true;
    }
    start = text.indexOf(topic, start + 1);
  }
  return false;
}
