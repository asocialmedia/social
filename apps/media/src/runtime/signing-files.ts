import { existsSync } from "node:fs";

// The mounted pair belongs to the worker that excludes private messages.
// Never mix an explicit credential with a file from another identity.
export function resolveSigningFiles(
  certPath: string | undefined,
  keyPath: string | undefined,
  exists: (path: string) => boolean = existsSync
) {
  if (certPath || keyPath) {
    return { certPath, keyPath };
  }
  const chain = "/run/secrets/asm-media/chain.pem";
  const key = "/run/secrets/asm-media/key.pem";
  return exists(chain) && exists(key)
    ? { certPath: chain, keyPath: key }
    : { certPath: undefined, keyPath: undefined };
}
