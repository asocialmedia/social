import type { BioSegment } from "../components/profile-utils";

export const POST_PILL_GAP = 4;

// Providers can send adjacent facets, literal spaces or several text fragments.
// Let the layout own the space at pill edges, keeping prose and line breaks intact.
export function inlineContentRows(segments: BioSegment[]): BioSegment[][] {
  if (segments.length < 2) {
    return [segments];
  }
  const rows: BioSegment[][] = [];
  let row: BioSegment[] = [];
  let text = "";
  const appendText = (value: string) => {
    if (value) {
      row.push({ type: "text", text: value });
    }
  };
  const breakRow = () => {
    rows.push(row);
    row = [];
  };
  // Only split the lines sharing a row with a pill. Normal paragraphs keep
  // their original line height and indentation, even in a post ending in tags.
  const flushText = (beforePill: boolean) => {
    let value = text.replaceAll("\r\n", "\n");
    text = "";
    if (row.length > 0) {
      const firstBreak = value.indexOf("\n");
      if (firstBreak === -1) {
        value = value.trimStart();
      } else {
        appendText(value.slice(0, firstBreak).trimStart());
        breakRow();
        value = value.slice(firstBreak + 1);
      }
    }
    if (beforePill) {
      const lastBreak = value.lastIndexOf("\n");
      if (lastBreak !== -1) {
        appendText(value.slice(0, lastBreak));
        breakRow();
        value = value.slice(lastBreak + 1);
      }
      value = value.trimEnd();
    }
    appendText(value);
  };
  for (const segment of segments) {
    if (segment.type === "text") {
      text += segment.text;
    } else {
      if (text) {
        flushText(true);
      }
      row.push(segment);
    }
  }
  if (text) {
    flushText(false);
  }
  rows.push(row);
  return rows;
}
