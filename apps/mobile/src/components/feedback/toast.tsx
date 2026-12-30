import { toastFeedback } from "@asm/ui/lib/toast-feedback";
import type { ToastSymbol } from "@asm/ui/lib/toast-feedback";
import { toastGlyph } from "@asm/ui/lib/toast-symbols";
import { GooeyToaster, gooeyToast } from "@asm/ui/native/gooey-toast";
import type { ToastButton, ToastOptions } from "@asm/ui/native/gooey-toast";
import type { ReactNode } from "react";
import Svg, { Path } from "react-native-svg";

export { GOOEY_FILL } from "@asm/ui/lib/toast-feedback";
// Web's corner radius, from the mounted `<GooeyToaster />` options.
const GOOEY_ROUNDNESS = 12;
// Web's `--gooey-width` / `--gooey-height`, overridden in
// `apps/web/src/components/auth/shell/gooey-toast.css`.
const GOOEY_WIDTH = 280;
const GOOEY_HEIGHT = 48;

export interface ToastMessage {
  button?: ToastButton;
  description?: ReactNode;
  duration?: number;
  icon?: ReactNode;
  symbol?: ToastSymbol;
  title?: string;
  variant?: "default" | "destructive";
}

export function toast(message: ToastMessage): void {
  const { button, description, duration = 5000, icon } = message;
  const { error, fill, symbol, title } = toastFeedback(message);
  const glyph = toastGlyph(symbol, error);
  const options: ToastOptions = {
    button,
    description,
    duration,
    fill,
    height: GOOEY_HEIGHT,
    icon:
      icon ??
      (symbol === "Check" ? undefined : (
        <Svg width={22.4} height={22.4} viewBox="0 0 24 24">
          <Path d={glyph.path} fill={glyph.color} fillRule="evenodd" />
        </Svg>
      )),
    roundness: GOOEY_ROUNDNESS,
    title,
    width: GOOEY_WIDTH,
  };

  // `destructive` is the app's existing spelling for the error state; the
  // library's states are the upstream ones.
  if (error) {
    gooeyToast.error(options);
    return;
  }
  gooeyToast.success(options);
}

export function Toaster(): ReactNode {
  return (
    <GooeyToaster offset={{ bottom: 16, right: 16 }} position="bottom-right" />
  );
}
