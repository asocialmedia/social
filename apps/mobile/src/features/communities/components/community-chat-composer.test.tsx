import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { useMessageTextDraft } from "@/features/messages/state/message-text-draft";

function Box({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
function Button({
  accessibilityLabel,
  accessibilityState,
  children,
  disabled,
  onPress,
}: {
  accessibilityLabel: string;
  accessibilityState?: { expanded?: boolean };
  children: ReactNode | ((props: { pressed: boolean }) => ReactNode);
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      disabled={disabled}
      onClick={onPress}
    >
      {typeof children === "function" ? children({ pressed: false }) : children}
    </button>
  );
}
const field = mock(
  ({
    value,
    placeholder,
  }: {
    value: string;
    placeholder: string;
    onChangeText: (text: string) => void;
    onSubmitEditing: () => void;
    onFocus: () => void;
  }) => <input value={value} placeholder={placeholder} readOnly />
);
const input = () => field.mock.calls.at(-1)?.[0];
const listener = () => ({ remove: mock() });
mock.module("react-native", () => ({
  ActivityIndicator: () => null,
  BackHandler: { addEventListener: listener },
  Keyboard: { addListener: listener, dismiss: mock() },
  Platform: { OS: "android" },
  Pressable: Button,
  StyleSheet: { create: (style: object) => style },
  Text: Box,
  TextInput: field,
  View: Box,
}));
mock.module("lucide-react-native", () => ({
  Reply: () => null,
  Smile: () => null,
  Send: () => null,
  X: () => null,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
mock.module("@/theme", () => ({
  useAppTheme: () => ({ theme: {}, isDark: false }),
}));
mock.module("@/components/surface/gradient-3d", () => ({ Gradient3D: Box }));
mock.module(
  "@/features/messages/components/message-expression-keyboard",
  () => ({ MessageExpressionKeyboard: () => <div>Sticker tray</div> })
);
const { CommunityChatComposer } = await import("./community-chat-composer");

test("community tools sit above the field and room drafts survive reply jumps and retries", async () => {
  const dom = new Window();
  const globals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    IS_REACT_ACT_ENVIRONMENT: true,
    document: dom.document,
    window: dom,
  })) {
    globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  const submit = mock();
  const discard = mock();
  const props = {
    accent: "#ff9500",
    channelName: "general",
    draftKey: "general-thread",
    thread: true,
    inputRef: { current: null },
    onClearReply: mock(),
    onDiscardFailedSend: discard,
    onSubmit: submit,
    onSticker: () => Promise.resolve(),
    onRetry: mock(),
    replyingToName: "Ada",
    replyText: "First post",
    sendError: null,
    sending: false,
  };
  try {
    await act(() => root.render(<CommunityChatComposer {...props} />));
    expect(input()?.placeholder).toBe("Reply to thread…");
    expect(host.textContent).toContain("First post");
    const trigger = [...host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-label") === "Open stickers and GIFs"
    );
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    await act(() => trigger?.click());
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(host.innerHTML.indexOf("Sticker tray")).toBeGreaterThan(-1);
    expect(host.innerHTML.indexOf("Sticker tray")).toBeLessThan(
      host.innerHTML.indexOf("<input")
    );
    await act(() => input()?.onFocus());
    expect(host.textContent).not.toContain("Sticker tray");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    await act(() => input()?.onChangeText("  hello  "));
    await act(() => root.render(null));
    await act(() =>
      root.render(<CommunityChatComposer {...props} draftKey="other-room" />)
    );
    expect(input()?.value).toBe("");
    await act(() => root.render(<CommunityChatComposer {...props} />));
    expect(input()?.value).toBe("  hello  ");
    await act(() => input()?.onSubmitEditing());
    expect(submit).toHaveBeenCalledWith("hello");
    await act(() =>
      root.render(<CommunityChatComposer {...props} sendError="Offline" />)
    );
    expect(input()?.value).toBe("  hello  ");
    await act(() => input()?.onChangeText("try again"));
    expect(discard).not.toHaveBeenCalled();
    expect(input()?.value).toBe("try again");
    await act(() => root.render(<CommunityChatComposer {...props} sending />));
    await act(() => input()?.onChangeText("next draft"));
    expect(input()?.value).toBe("next draft");
    await act(() => input()?.onSubmitEditing());
    expect(submit).toHaveBeenCalledTimes(1);
    await act(() => useMessageTextDraft.getState().clear(props.draftKey));
    expect(input()?.value).toBe("");
    expect(
      host
        .querySelector("button[aria-label='Send message']")
        ?.hasAttribute("disabled")
    ).toBe(true);
  } finally {
    await act(() => root.unmount());
    useMessageTextDraft.getState().clear(props.draftKey);
    await dom.happyDOM.close();
    for (const [key, descriptor] of globals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
  }
});
