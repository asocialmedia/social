// Only the latest tap should navigate when the router becomes ready.
export function createPushNavigation(
  navigate: (path: string) => void,
  isReady: () => boolean
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }
  function open(path: string) {
    cancel();
    if (isReady()) {
      navigate(path);
      return;
    }
    timer = setTimeout(() => open(path), 100);
  }
  return { open, cancel };
}
