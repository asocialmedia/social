import { createLogger } from "@asm/logger";

import { viewPolicyWasm } from "./view-policy.generated";

type ViewDelta = (
  hasClaim: number,
  elapsedMs: number,
  verified: number,
  accountAgeMs: number,
  qualified: number
) => number;

// Keep the transaction available on runtimes where Wasm compilation is disabled.
export const fallbackViewDelta: ViewDelta = (
  claim,
  elapsed,
  verified,
  age,
  qualified
) =>
  Number(!claim || elapsed >= 86_400_000) +
  2 * Number(Boolean(verified && !qualified && age >= 172_800_000));

function loadPolicy(): ViewDelta {
  try {
    const policyModule = new WebAssembly.Module(
      Buffer.from(viewPolicyWasm, "base64")
    );
    const { view_delta: decide } = new WebAssembly.Instance(policyModule)
      .exports;
    if (typeof decide === "function") {
      return decide as ViewDelta;
    }
  } catch {
    // Log once per process without including reader or post identifiers.
  }
  createLogger({ serviceName: "post-views" }).warn(
    { event: "post.views.policy.fallback" },
    "Using local view policy fallback"
  );
  return fallbackViewDelta;
}

export const viewDelta = loadPolicy();
