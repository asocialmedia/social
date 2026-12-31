import { expect, mock, test } from "bun:test";

import { Window } from "happy-dom";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { messageAtPoint } from "../lib/message-gestures";
import type { MessageFrame } from "../lib/message-gestures";
import type { OutgoingMessage, TranscriptItem } from "../lib/transcript-rows";

const layout = { x: 0, y: 120, width: 310, height: 44 };
let emitLayout: (() => void) | undefined;
mock.module("react-native", () => ({
  View: ({
    children,
    onLayout,
  }: {
    children: ReactNode;
    onLayout: (event: { nativeEvent: { layout: typeof layout } }) => void;
  }) => {
    emitLayout = () => onLayout({ nativeEvent: { layout } });
    return <div>{children}</div>;
  },
}));
const { TranscriptMessageCell } = await import("./transcript-message-cell");

test("confirmation registers an outgoing cell's saved layout without a second layout event", async () => {
  const dom = new Window();
  const bindings = {
    document: dom.document,
    window: dom,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(bindings)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const root = createRoot(document.createElement("div"));
  let measured: Record<string, MessageFrame> = {};
  const frames = {
    modify(
      change?: (
        prior: Record<string, MessageFrame>
      ) => Record<string, MessageFrame>
    ) {
      if (change) {
        measured = change(measured);
      }
    },
  };
  const outgoing: OutgoingMessage = {
    acknowledged: false,
    id: "message",
    payload: { content: "On my way.", type: "text" },
    revision: 0,
    startedAt: 100,
  };
  const render = (item: TranscriptItem) =>
    act(() => {
      root.render(
        <TranscriptMessageCell
          cellKey={item.key}
          frames={frames}
          index={0}
          item={item}
          style={undefined}
        >
          <span>On my way.</span>
        </TranscriptMessageCell>
      );
    });
  try {
    await render({
      key: outgoing.id,
      kind: "outgoing",
      outgoing,
      receipt: null,
    });
    emitLayout?.();
    expect(messageAtPoint(measured, 135)).toBeNull();
    await render({
      key: outgoing.id,
      kind: "message",
      message: {
        ciphertext: "fixture",
        conversationId: "dm",
        createdAt: "2026-12-31T12:00:00.000Z",
        deletedAt: null,
        editedAt: null,
        id: outgoing.id,
        iv: "fixture",
        ratchetIndex: 1,
        senderId: "viewer",
      },
    });
    expect(messageAtPoint(measured, 135)).toBe(outgoing.id);
  } finally {
    await act(() => root.unmount());
    expect(measured).toEqual({});
    for (const [key, descriptor] of originals) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
    await dom.happyDOM.close();
  }
});
