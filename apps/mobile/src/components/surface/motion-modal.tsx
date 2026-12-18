import { Modal } from "react-native";
import type { ModalProps } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

export function MotionModal({ animationType, ...props }: ModalProps) {
  const reduced = useReducedMotion();
  return <Modal {...props} animationType={reduced ? "none" : animationType} />;
}
