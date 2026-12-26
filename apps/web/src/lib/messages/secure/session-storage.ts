const direct =
  /^\["asm-direct-pin-v1","(?<actor>[\w-]{1,128})","(?<device>[\w-]{1,128})","[\w-]{1,128}","[\w-]{1,128}"\]$/u;
const den =
  /^\["asm-den-v1","(?<actor>[\w-]{1,128})","(?<device>[\w-]{1,128})","[\w-]{1,128}",(?<version>0|[1-9]\d{0,15})\](?::[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})?$/u;

function bindingScope(name: string) {
  const match = (direct.exec(name) ?? den.exec(name))?.groups;
  if (
    !match ||
    (match.version && !Number.isSafeInteger(Number(match.version)))
  ) {
    return null;
  }
  return { actor: match.actor, device: match.device };
}

export function belongsToDevice(name: string, actor: string, device: string) {
  const scope = bindingScope(name);
  return scope?.actor === actor && scope.device === device;
}

export function clearSessionStorage(deletedActor?: string) {
  try {
    for (const name of Object.keys(localStorage)) {
      const scope = bindingScope(name);
      if (scope && scope.actor !== deletedActor) {
        continue;
      }
      if (
        (name === "asm:privacy:recommendations" ||
          name === "asm:privacy:searchMetrics") &&
        localStorage.getItem(name) === "off"
      ) {
        continue;
      }
      localStorage.removeItem(name);
    }
  } finally {
    sessionStorage.clear();
  }
}
