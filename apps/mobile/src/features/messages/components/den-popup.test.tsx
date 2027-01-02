import { expect, mock, test } from "bun:test";

import type { PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Box({
  children,
  className,
}: PropsWithChildren<{ className?: string }>) {
  return <div className={className}>{children}</div>;
}
let close: (() => void) | undefined;
mock.module("react-native", () => ({
  View: Box,
  KeyboardAvoidingView: Box,
  Pressable: Box,
  Platform: { OS: "android" },
  StyleSheet: { absoluteFill: {} },
  ScrollView: ({ children }: PropsWithChildren) => <main>{children}</main>,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 32, bottom: 12 }),
}));
mock.module("lucide-react-native", () => ({
  Ticket: mock(),
  X: mock(),
  Users: mock(),
}));
mock.module("@/components/surface/recipes", () => ({ panel3d: () => ({}) }));
mock.module("@/components/surface/icon-button-3d", () => ({
  IconButton3D: () => null,
}));
mock.module("@/components/surface/motion-modal", () => ({
  MotionModal: ({
    onRequestClose,
    children,
  }: PropsWithChildren<{ onRequestClose: () => void }>) => {
    close = onRequestClose;
    return <section>{children}</section>;
  },
}));
mock.module("@/features/settings/components/settings-ui", () => ({
  SettingsSectionHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));

const { DenPopup } = await import("./den-popup");
test("both Den forms center the panel and keep actions outside the scrollable body", () => {
  for (const mode of ["join", "create"] as const) {
    const onClose = mock();
    const html = renderToStaticMarkup(
      <DenPopup mode={mode} busy={false} onClose={onClose} footer="Actions">
        Fields
      </DenPopup>
    );
    expect(html).toContain("items-center justify-center");
    expect(html).toContain(mode === "join" ? "Join a den" : "New den");
    expect(html).toContain("<main>Fields</main>");
    expect(html.indexOf("Actions")).toBeGreaterThan(html.indexOf("</main>"));
    close?.();
    expect(onClose).toHaveBeenCalledTimes(1);
  }
});
test("Android Back cannot dismiss a pending Den request", () => {
  const onClose = mock();
  renderToStaticMarkup(
    <DenPopup mode="create" busy onClose={onClose} footer="Actions">
      Fields
    </DenPopup>
  );
  close?.();
  expect(onClose).not.toHaveBeenCalled();
});
