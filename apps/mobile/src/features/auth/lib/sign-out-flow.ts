export async function runSignOutFlow({
  navigate,
  unregister,
  revoke,
  clear,
  complete,
}: {
  navigate: () => void;
  unregister: () => Promise<unknown>;
  revoke: () => Promise<unknown>;
  clear: () => void | Promise<void>;
  complete: () => void;
}): Promise<void> {
  navigate();
  try {
    try {
      await unregister();
    } finally {
      await revoke();
    }
  } finally {
    try {
      await clear();
    } finally {
      complete();
    }
  }
}
