import { useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";
import type { FlatListProps } from "react-native";
import { View } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import type { MessageFrame } from "../lib/message-gestures";
import type { TranscriptItem } from "../lib/transcript-rows";

export type TranscriptMessageCellProps = ComponentProps<
  NonNullable<FlatListProps<TranscriptItem>["CellRendererComponent"]>
>;
type MessageFrames = Pick<SharedValue<Record<string, MessageFrame>>, "modify">;

function registerFrame(frames: MessageFrames, id: string, frame: MessageFrame) {
  frames.modify((previous) => {
    "worklet";
    return { ...previous, [id]: frame };
  });
}

export function TranscriptMessageCell({
  item,
  children,
  onLayout,
  style,
  frames,
}: TranscriptMessageCellProps & { frames: MessageFrames }) {
  const id = item.kind === "message" ? item.message.id : null;
  const latestFrame = useRef<MessageFrame | null>(null);
  useLayoutEffect(() => {
    if (!id) {
      return;
    }
    // Confirmation can reuse the same cell without triggering another layout event.
    if (latestFrame.current) {
      registerFrame(frames, id, latestFrame.current);
    }
    return () => {
      frames.modify((previous) => {
        "worklet";
        return Object.fromEntries(
          Object.entries(previous).filter(([key]) => key !== id)
        );
      });
    };
  }, [frames, id]);

  return (
    <View
      collapsable={false}
      style={style}
      onLayout={(event) => {
        onLayout?.(event);
        const { y, height } = event.nativeEvent.layout;
        const frame = { height, y };
        latestFrame.current = frame;
        if (id) {
          registerFrame(frames, id, frame);
        }
      }}
    >
      {children}
    </View>
  );
}
