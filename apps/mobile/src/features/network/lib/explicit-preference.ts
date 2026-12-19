// iOS allows opting out in the app. Opting in is a website action.
export function explicitPreferenceAction(
  platform: string,
  enabled: boolean,
  requested: boolean,
  confirmed = false
) {
  if (!requested) {
    return "hide";
  }
  if (platform === "ios" || enabled) {
    return "ignore";
  }
  return confirmed ? "show" : "confirm";
}
