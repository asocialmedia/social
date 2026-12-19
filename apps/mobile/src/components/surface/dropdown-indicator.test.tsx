import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Surface({
  children,
  pointerEvents,
  accessible,
  style,
}: {
  children: ReactNode;
  pointerEvents: string;
  accessible: boolean;
  style: { boxShadow: string };
}) {
  return (
    <span
      data-pointer={pointerEvents}
      data-accessible={accessible}
      data-shadow={style.boxShadow}
    >
      {children}
    </span>
  );
}
function Chevron({ style }: { style: { transform: { rotate: string }[] } }) {
  return <span data-rotation={style.transform[0]?.rotate} />;
}
mock.module("react-native", () => ({ View: Surface }));
mock.module("lucide-react-native", () => ({ ChevronDown: Chevron }));
const { DropdownIndicator } = await import("./dropdown-indicator");

for (const isDark of [false, true]) {
  for (const expanded of [false, true]) {
    test(`disclosure stays decorative and tracks direction (dark=${isDark}, expanded=${expanded})`, () => {
      const html = renderToStaticMarkup(
        <DropdownIndicator isDark={isDark} expanded={expanded} />
      );
      expect(html).toContain('data-pointer="none"');
      expect(html).toContain('data-accessible="false"');
      expect(html).toContain("inset");
      expect(html).toContain(`data-rotation="${expanded ? "180deg" : "0deg"}"`);
    });
  }
}
