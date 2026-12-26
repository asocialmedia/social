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

const accountPin =
  /^asm:verify:v2:\["(?<owner>[\w-]{1,128})","[\w-]{1,128}"\]$/u;
const fingerprint = /^[\da-f]{8}(?:-[\da-f]{8}){3}$/u;

export function keepVerification(
  name: string,
  value: string | null,
  deletedActor?: string
) {
  const owner = accountPin.exec(name)?.groups?.owner;
  // An empty scoped value records an explicit decision to stop trusting an older pin.
  return Boolean(
    owner &&
    owner !== deletedActor &&
    value !== null &&
    (value === "" || fingerprint.test(value))
  );
}

export async function clearSessionStorage(deletedActor?: string) {
  const migrations: Promise<void>[] = [];
  try {
    for (const name of Object.keys(localStorage)) {
      const actor = /^asm_msg_secret_(?<actor>[\w-]{1,128})$/u.exec(name)
        ?.groups?.actor;
      if (actor && actor !== deletedActor) {
        const secret = localStorage.getItem(name);
        if (secret && /^[\w-]{1,256}$/u.test(secret)) {
          migrations.push(
            import("../crypto").then((module) =>
              module.preserveLegacyVerifier(actor, secret)
            )
          );
          continue;
        }
      }
      const scope = bindingScope(name);
      if (
        (scope && scope.actor !== deletedActor) ||
        (name.startsWith("asm:verify:v2:") &&
          keepVerification(name, localStorage.getItem(name), deletedActor))
      ) {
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
  await Promise.allSettled(migrations);
}
