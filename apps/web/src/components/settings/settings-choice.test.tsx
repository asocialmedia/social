import { expect, test } from "bun:test";

import { Globe2 } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";

import { SettingsChoice } from "./settings-choice";

test("access and reply selections keep the radio state and raised tile in sync", () => {
  for (const selected of [true, false]) {
    const html = renderToStaticMarkup(
      <SettingsChoice
        name="access"
        icon={Globe2}
        label="Public"
        detail="Anyone can read and join."
        selected={selected}
        disabled
        onSelect={() => {}}
      />
    );
    expect(html).toContain('type="radio"');
    expect(html).toContain('disabled=""');
    expect(html).toContain("Anyone can read and join.");
    expect(html).toContain(`data-selected="${selected}"`);
    expect(html).toContain(
      `data-state="${selected ? "checked" : "unchecked"}"`
    );
    expect(html.includes('checked=""')).toBe(selected);
  }
});
