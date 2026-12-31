"use client";

import { toast as gooeyToast } from "gooey-toast";
import type { ToastButton, ToastOptions } from "gooey-toast";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { toastFeedback } from "./toast-feedback";
import type { ToastSymbol } from "./toast-feedback";
import { toastGlyph } from "./toast-symbols";

export { GOOEY_FILL } from "./toast-feedback";

type ToastVariant = "default" | "destructive";

interface ToastMessage {
  // Optional action button rendered in the toast body (e.g. "Undo"). The click
  // runs the handler and stops there - the toast then dismisses on its own
  // duration, so a short `duration` keeps an action toast from lingering.
  button?: ToastButton;
  description?: ReactNode;
  duration?: number;
  icon?: ReactNode;
  styles?: ToastOptions["styles"];
  symbol?: ToastSymbol;
  title?: string;
  variant?: ToastVariant;
}

function resolveNode(node: ReactNode) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return;
  }
  if (typeof node === "string" || typeof node === "number") {
    return node;
  }
  const container = document.createElement("span");
  const root = createRoot(container);
  try {
    flushSync(() => root.render(node));
    // The library clones the node again whenever another toast joins the stack.
    return container.cloneNode(true);
  } finally {
    root.unmount();
  }
}

function renderSymbol(symbol: ToastSymbol, error: boolean) {
  const glyph = toastGlyph(symbol, error);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.dataset.toastSymbol = symbol;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", glyph.color);
  path.setAttribute("fill-rule", "evenodd");
  path.setAttribute("d", glyph.path);
  svg.append(path);
  return svg;
}

function showToast(message: ToastMessage) {
  const { button, description, duration = 5000, icon, styles } = message;
  const { error, fill, symbol, title } = toastFeedback(message);
  const options: ToastOptions = {
    button,
    description: resolveNode(description),
    duration,
    fill,
    icon: resolveNode(icon) ?? renderSymbol(symbol, error),
    roundness: 12,
    styles: button ? { button: "btn-3d", ...styles } : styles,
    title,
  };
  if (error) {
    gooeyToast.error(options);
  } else {
    gooeyToast.success(options);
  }
}

export function toast(message: ToastMessage) {
  if (typeof document === "undefined") {
    return;
  }
  // Only caller-supplied React nodes need a separate render after commit.
  if (message.icon || typeof message.description === "object") {
    queueMicrotask(() => showToast(message));
  } else {
    showToast(message);
  }
}

export function useToast() {
  return { toast };
}
