import { Check } from "lucide-react-native";
import { View } from "react-native";

import { useAppTheme } from "@/theme";

import { Gradient3D } from "./gradient-3d";
import { ORANGE_GRADIENT } from "./recipes";

export function Radio3D({ checked }: { checked: boolean }) {
  return <SelectionMark checked={checked} square={false} />;
}

export function Checkbox3D({ checked }: { checked: boolean }) {
  return <SelectionMark checked={checked} square />;
}

function SelectionMark({
  checked,
  square,
}: {
  checked: boolean;
  square: boolean;
}) {
  const radius = square ? 6 : 11;
  const { isDark } = useAppTheme();
  if (!checked) {
    return (
      <View
        style={{
          height: 22,
          width: 22,
          borderRadius: radius,
          backgroundColor: isDark ? "#232323" : "#f4f4f4",
          boxShadow: isDark
            ? "inset 0 1px 3px rgba(0,0,0,0.3), inset 0 0 0 1px rgba(255,255,255,0.05), 0 0 0 1px rgba(255,255,255,0.12), 0 1px 1px rgba(255,255,255,0.05)"
            : "inset 0 1px 3px rgba(0,0,0,0.12), inset 0 0 0 1px rgba(255,255,255,0.8), 0 0 0 1px rgba(0,0,0,0.12), 0 1px 1px rgba(255,255,255,0.7)",
        }}
      />
    );
  }
  return (
    <Gradient3D
      radius={radius}
      colors={ORANGE_GRADIENT}
      style={{
        height: 22,
        width: 22,
        alignItems: "center",
        justifyContent: "center",
      }}
      shadows={
        isDark
          ? "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1px 2px rgba(255,255,255,0.5), 0 0 0 1px rgba(170,60,0,0.95), 0 2px 4px rgba(0,0,0,0.2)"
          : "inset 0 0 0 1px rgba(255,255,255,0.5), inset 0 1px 2px rgba(255,255,255,0.65), 0 0 0 1px rgba(170,60,0,0.45), 0 2px 4px rgba(0,0,0,0.15)"
      }
    >
      {square ? (
        <Check color="#fff" size={16} strokeWidth={3} />
      ) : (
        <View
          style={{
            height: 8,
            width: 8,
            borderRadius: 4,
            backgroundColor: "#fff",
            boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
          }}
        />
      )}
    </Gradient3D>
  );
}
