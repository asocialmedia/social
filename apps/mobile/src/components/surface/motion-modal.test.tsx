import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";
import type { ModalProps } from "react-native";

let reduced = false;
mock.module("react-native", () => ({
  Modal: ({ animationType, children, visible }: ModalProps) =>
    visible ? <div data-animation={animationType}>{children}</div> : null,
}));
mock.module("react-native-reanimated", () => ({
  useReducedMotion: () => reduced,
}));
const { MotionModal } = await import("./motion-modal");

test("modal transitions respect reduced motion without changing visibility or content", () => {
  for (const mode of ["slide", "fade"] as const) {
    reduced = false;
    const modal = (
      <MotionModal visible animationType={mode}>
        Details
      </MotionModal>
    );
    expect(renderToStaticMarkup(modal)).toContain(`data-animation="${mode}"`);
    reduced = true;
    expect(renderToStaticMarkup(modal)).toBe(
      '<div data-animation="none">Details</div>'
    );
  }
  expect(renderToStaticMarkup(<MotionModal visible={false} />)).toBe("");
});
