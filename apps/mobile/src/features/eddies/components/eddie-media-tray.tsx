import { View, useWindowDimensions } from "react-native";

import { GifPicker } from "@/components/media/gif-picker";
import { ZephGrid } from "@/components/media/zeph-grid";
import { useAppTheme } from "@/theme";

import type { useEddieSender } from "./use-eddie-sender";

export function EddieMediaTray({
  picker,
  disabled,
  sender,
  onClose,
}: {
  picker: "sticker" | "gif";
  disabled: boolean;
  sender: Pick<ReturnType<typeof useEddieSender>, "pickSticker" | "pickGif">;
  onClose: () => void;
}) {
  const { theme } = useAppTheme();
  const { height } = useWindowDimensions();
  return (
    <View
      className="mt-2 border-t pt-2"
      style={{
        height: Math.min(284, Math.max(180, height * 0.34)),
        borderTopColor: theme.dividerLine,
      }}
    >
      {picker === "sticker" ? (
        <ZephGrid
          disabled={disabled}
          onSelect={(item) => {
            onClose();
            sender.pickSticker(item);
          }}
        />
      ) : (
        <GifPicker
          disabled={disabled}
          onSelect={(gif) => {
            onClose();
            sender.pickGif(gif);
          }}
        />
      )}
    </View>
  );
}
