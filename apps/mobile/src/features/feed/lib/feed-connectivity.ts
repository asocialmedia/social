import type { PollerNetworkState } from "@/lib/network/foreground-network-poller";

export function watchFeedConnectivity(onChange: (online: boolean) => void) {
  let observed = false;
  let online = true;
  function apply(state: PollerNetworkState) {
    const next =
      state.isConnected !== false && state.isInternetReachable !== false;
    if (next === online) {
      return;
    }
    online = next;
    onChange(online);
  }
  return {
    event(state: PollerNetworkState) {
      observed = true;
      apply(state);
    },
    initial(state: PollerNetworkState) {
      if (!observed) {
        apply(state);
      }
    },
  };
}
