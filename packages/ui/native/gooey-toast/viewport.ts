import { HOVER_RESUME_DELAY } from "./internal";
import {
  dismissToast,
  isTimedDuration,
  setDefaultPosition,
  store,
  timeoutKey,
} from "./store";
import type { ToastRecord } from "./store";
import { registerToaster } from "./toast";
import type { ToastPosition } from "./types";

interface Host {
  position?: ToastPosition;
  render: (records: ToastRecord[], paused: boolean) => void;
}

interface Countdown {
  remaining: number;
  deadline?: number;
  timer?: ReturnType<typeof setTimeout>;
}

// The composer opens a second native window. Only the frontmost window paints
// toasts, but both windows share one countdown for each toast instance.
const hosts: Host[] = [];
const countdowns = new Map<string, Countdown>();
let unsubscribe: (() => void) | undefined;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;
let paused = false;

export function remainingTime(record: ToastRecord): number {
  const countdown = countdowns.get(timeoutKey(record));
  if (!countdown) {
    return record.duration ?? 0;
  }
  return countdown.deadline === undefined
    ? countdown.remaining
    : Math.max(0, countdown.deadline - performance.now());
}

function refresh(records: ToastRecord[]) {
  const live = new Set<string>();
  for (const record of records) {
    if (record.exiting || !isTimedDuration(record.duration)) {
      continue;
    }
    const key = timeoutKey(record);
    live.add(key);
    const countdown: Countdown = countdowns.get(key) ?? {
      remaining: record.duration,
    };
    if (!paused && countdown.timer === undefined) {
      countdown.deadline = performance.now() + countdown.remaining;
      countdown.timer = setTimeout(
        () => dismissToast(record.id),
        countdown.remaining
      );
    }
    countdowns.set(key, countdown);
  }
  for (const [key, countdown] of countdowns) {
    if (!live.has(key)) {
      clearTimeout(countdown.timer);
      countdowns.delete(key);
    }
  }
  hosts.at(-1)?.render(records, paused);
}

export function pauseStack() {
  clearTimeout(resumeTimer);
  if (paused) {
    return;
  }
  paused = true;
  for (const record of store.toasts) {
    const countdown = countdowns.get(timeoutKey(record));
    if (countdown) {
      countdown.remaining = remainingTime(record);
      clearTimeout(countdown.timer);
      countdown.deadline = undefined;
      countdown.timer = undefined;
    }
  }
  refresh(store.toasts);
}

export function resumeStack() {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    paused = false;
    refresh(store.toasts);
  }, HOVER_RESUME_DELAY);
}

function activateHost() {
  clearTimeout(resumeTimer);
  paused = false;
  const host = hosts.at(-1);
  if (host?.position !== undefined) {
    setDefaultPosition(host.position);
  }
  refresh(host ? store.toasts : []);
}

export function attachViewport(host: Host) {
  if (hosts.length === 0) {
    unsubscribe = store.subscribe(refresh);
    registerToaster({
      unmount: () => store.update(() => []),
      update: () => refresh(store.toasts),
    });
  }
  hosts.at(-1)?.render([], false);
  hosts.push(host);
  activateHost();

  return () => {
    const index = hosts.indexOf(host);
    if (index === -1) {
      return;
    }
    hosts.splice(index, 1);
    if (index === hosts.length) {
      activateHost();
    }
    if (hosts.length === 0) {
      unsubscribe?.();
      unsubscribe = undefined;
      registerToaster(null);
    }
  };
}
