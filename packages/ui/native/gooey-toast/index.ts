// Native toast API shared by the app and modal windows.

export { GooeyToaster } from "./gooey-toaster";
export type { GooeyToasterProps } from "./gooey-toaster";
export { GooeyToast } from "./gooey-toast";
export type { GooeyToastProps } from "./gooey-toast";
export {
  configureToaster,
  createToaster,
  gooeyToast,
  mountToaster,
  toast,
  unmountToaster,
} from "./toast";
export {
  AUTO_COLLAPSE_DELAY,
  AUTO_EXPAND_DELAY,
  DEFAULT_DURATION,
  resolvePlacement,
} from "./internal";
export type { ToastPlacement } from "./internal";
export { TOAST_POSITIONS } from "./types";
export type {
  ToastAutopilot,
  ToastButton,
  ToastOptions,
  ToastPosition,
  ToastPromiseOptions,
  ToastRenderable,
  ToastState,
  ToastStyles,
  ToasterHandle,
  ToasterOffsetConfig,
  ToasterOffsetValue,
  ToasterOptions,
} from "./types";
