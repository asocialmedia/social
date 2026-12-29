// Standing, which caps rewards from views and shares, determines the next unlock.
export function communityCreationProgress(quota: {
  maxed: boolean;
  nextRequirement: number | null;
  owned: number;
  reachAura: number;
  reachCounted: number;
  standing: number;
}) {
  const target = quota.nextRequirement;
  const full = quota.maxed || target === null;
  const ordinal = ["1st", "2nd", "3rd"][quota.owned] ?? `${quota.owned + 1}th`;
  const fraction =
    full || target <= 0 ? 1 : Math.min(1, Math.max(0, quota.standing / target));
  const circumference = 2 * Math.PI * 26;
  return {
    fraction,
    arc: [circumference * fraction, circumference],
    title: full
      ? "Community limit reached"
      : `Unlock your ${ordinal} community`,
    detail: full
      ? `You own ${quota.owned} communities`
      : `${quota.standing.toLocaleString("en-US")} / ${target.toLocaleString("en-US")} standing`,
    remaining: full
      ? null
      : Math.max(0, target - quota.standing).toLocaleString("en-US"),
    allowance:
      !full && quota.reachAura > quota.reachCounted
        ? `Views and shares contribute at most ${quota.reachCounted.toLocaleString("en-US")} standing.`
        : null,
  };
}
