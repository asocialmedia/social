interface Choice {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}
interface Request {
  title: string;
  description: string;
  choices: Choice[];
  dismissible: boolean;
}

const queue: Request[] = [];
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function showDialog(
  title: string,
  description: string,
  choices: Choice[] = [{ text: "OK" }],
  options?: { cancelable: boolean }
) {
  queue.push({
    title,
    description,
    choices,
    dismissible: options?.cancelable !== false,
  });
  notify();
}
export function subscribeDialogs(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function currentDialog(): Request | undefined {
  return queue[0];
}
export function resolveDialog(request: Request, choice?: Choice) {
  if (queue[0] !== request || (!choice && !request.dismissible)) {
    return;
  }
  queue.shift();
  notify();
  choice?.onPress?.();
}
