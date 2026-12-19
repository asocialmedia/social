import { expect, test } from "bun:test";

import { Button } from "@asm/ui/shadui/button";
import { Checkbox } from "@asm/ui/shadui/checkbox";
import { RadioGroup, RadioGroupItem } from "@asm/ui/shadui/radio-group";
import { Switch } from "@asm/ui/shadui/switch";
import { renderToStaticMarkup } from "react-dom/server";

test("tactile controls expose labels, roles and checked state during server rendering", () => {
  const html = renderToStaticMarkup(
    <>
      <Checkbox aria-label="Accept" defaultChecked />
      <Switch aria-label="Mute" defaultChecked />
      <RadioGroup aria-label="Theme" defaultValue="dark">
        <RadioGroupItem value="dark" aria-label="Dark" />
      </RadioGroup>
    </>
  );
  for (const [role, label] of [
    ["checkbox", "Accept"],
    ["switch", "Mute"],
    ["radio", "Dark"],
  ]) {
    const control = html
      .split("<button")
      .find((part) => part.includes(`role="${role}"`));
    expect(control).toContain(`aria-label="${label}"`);
    expect(control).toContain('aria-checked="true"');
    expect(control).toContain(`premium-${role}`);
    expect(control).not.toContain("focus-visible:outline-none");
  }
});

test("compact raised buttons keep their touch styles and accessible name", () => {
  const html = renderToStaticMarkup(
    <Button size="sm" variant="premium-neutral" disabled>
      Cancel
    </Button>
  );
  expect(html).toContain("btn-3d-gray");
  expect(html).toContain("motion-reduce:transition-none");
  expect(html).toContain("focus-visible:outline-2");
  expect(html).toContain("disabled");
  expect(html).toContain(">Cancel</button>");
});
