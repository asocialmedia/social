import { expect, mock, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

const presses = new Map<string, () => void>();
function Tab({
  accessibilityLabel,
  accessibilityState,
  children,
  disabled,
  onPress,
}: {
  accessibilityLabel: string;
  accessibilityState: { selected: boolean };
  children: ReactNode;
  disabled: boolean;
  onPress: () => void;
}) {
  presses.set(accessibilityLabel, onPress);
  return (
    <button
      type="button"
      role="tab"
      disabled={disabled}
      aria-selected={accessibilityState.selected}
    >
      {children}
    </button>
  );
}

mock.module("react-native", () => ({
  View: Container,
  Text: Container,
  Pressable: Tab,
  StyleSheet: { absoluteFill: {} },
}));
mock.module("lucide-react-native", () => ({
  Link2: () => null,
  MessagesSquare: () => null,
  QrCode: () => null,
  Share2: () => null,
}));
mock.module("@/components/surface/gradient-3d", () => ({
  Gradient3D: () => <span>raised</span>,
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {}, isDark: true }),
}));

const { ShareTabs } = await import("./share-tabs");

test("only the selected share destination is raised and each tab switches destinations", () => {
  const change = mock();
  const html = renderToStaticMarkup(
    <ShareTabs
      active="messages"
      messagesAvailable
      pending={false}
      onChange={change}
    />
  );
  expect(html.match(/raised/g)).toHaveLength(1);
  expect(html).toContain(
    'aria-selected="true"><span>raised</span><div>Messages'
  );
  for (const [label, value] of [
    ["Social", "social"],
    ["Link", "link"],
    ["QR Code", "qr"],
    ["Messages", "messages"],
  ]) {
    presses.get(label)?.();
    expect(change).toHaveBeenLastCalledWith(value);
  }
});

test("hides unavailable messaging and locks all visible tabs during a send", () => {
  const html = renderToStaticMarkup(
    <ShareTabs
      active="link"
      messagesAvailable={false}
      pending
      onChange={mock()}
    />
  );
  expect(html).not.toContain("Messages");
  expect(html.match(/disabled/g)).toHaveLength(3);
});
