import { advanceGustHeader } from "@asm/ui/lib/gust-header";

export const initialGustNavigation = {
  anchor: 0,
  dockVisible: false,
  visible: true,
};

export function advanceGustNavigation(
  offset: number,
  previous: typeof initialGustNavigation
) {
  "worklet";
  const header = advanceGustHeader(offset, previous);
  if (header === previous) {
    return previous;
  }
  // Enter with just the tabs. Reveal the dock on a real reversal, never on layout.
  return {
    ...header,
    dockVisible: header.visible && (previous.dockVisible || !previous.visible),
  };
}
