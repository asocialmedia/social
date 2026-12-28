import { expect, mock, test } from "bun:test";

import type { BackHandlerProps } from "@expo/ui/jetpack-compose";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

function Container({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}

const captureBack = mock((_props: BackHandlerProps) => null);

mock.module("@expo/ui", () => ({
  BottomSheet: Container,
  Host: Container,
  RNHostView: Container,
}));
mock.module("./sheet-back-handler", () => ({ SheetBackHandler: captureBack }));
mock.module("./messages-primitives", () => ({
  MessagesIconButton: () => null,
}));
mock.module("lucide-react-native", () => ({ X: () => null }));
mock.module("@/theme", () => ({ useAppTheme: () => ({ theme: {} }) }));
mock.module("react-native", () => ({
  ScrollView: Container,
  Text: Container,
  View: Container,
  useWindowDimensions: () => ({ height: 800, width: 400 }),
}));

const { MessageSheet } = await import("./message-sheet");

test("Back closes the viewer first and returns control to the sheet after dismissal", () => {
  const closeSheet = mock(() => {});
  const closeViewer = mock(() => {});
  function renderSheet(onOverlayBack?: () => void) {
    renderToStaticMarkup(
      <MessageSheet
        open
        title="Details"
        onClose={closeSheet}
        onOverlayBack={onOverlayBack}
      >
        Details
      </MessageSheet>
    );
    return captureBack.mock.calls.at(-1)?.[0];
  }

  const handler = renderSheet(closeViewer);
  expect(handler?.enabled).toBe(true);
  handler?.onBack();
  expect(closeViewer).toHaveBeenCalledTimes(1);
  expect(closeSheet).not.toHaveBeenCalled();
  expect(renderSheet()?.enabled).toBe(false);
});
