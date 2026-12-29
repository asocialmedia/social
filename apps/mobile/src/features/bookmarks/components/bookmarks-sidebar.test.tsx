import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const actions: (() => void)[] = [];
const push = mock();
function Surface({
  children,
  onPress,
}: {
  children?: ReactNode;
  onPress?: () => void;
}) {
  if (onPress) {
    actions.push(onPress);
  }
  return <span>{children}</span>;
}
mock.module("react-native", () => ({
  Pressable: Surface,
  Text: Surface,
  View: Surface,
}));
mock.module("expo-router", () => ({ useRouter: () => ({ push }) }));
mock.module("lucide-react-native", () => ({
  Bookmark: Surface,
  Clapperboard: Surface,
  Globe: Surface,
  History: Surface,
  Newspaper: Surface,
  ChevronRight: Surface,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("@/features/home/components/right-sidebar-content", () => ({
  RightSidebarContent: Surface,
}));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsCard: Surface,
  SettingsDialogIcon: Surface,
  SettingsWell: Surface,
}));
const { BookmarksSidebar } = await import("./bookmarks-sidebar");

test("native drawer totals saved categories and closes on category or history navigation", () => {
  const close = mock();
  const select = mock();
  const html = renderToStaticMarkup(
    <BookmarksSidebar
      counts={{ postCount: 9, gustCount: 0, hnCount: 3 }}
      onSelect={select}
      onClose={close}
    />
  );
  expect(html).toContain(">12<");
  expect(html).toContain("Gusts");
  expect(actions).toHaveLength(4);
  for (const action of actions) {
    action();
  }
  expect(select.mock.calls).toEqual([["posts"], ["gusts"], ["world"]]);
  expect(push).toHaveBeenCalledWith("/history");
  expect(close).toHaveBeenCalledTimes(4);
});
