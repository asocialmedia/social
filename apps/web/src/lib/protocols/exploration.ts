import type { NetworkProfile } from "@asm/protocols/discovery";

export function explorationMode(profile: NetworkProfile) {
  return profile.exploration ?? "adaptive";
}
