import type { PollerNetworkState } from "./foreground-network-poller";

// Android can report a lost default network while an app is suspended, then
// restore it as soon as the activity resumes. Confirm losses while visible.
export function foregroundConnectivity({
  initiallyOffline,
  read,
  onChange,
  confirmAfterMs = 1000,
}: {
  initiallyOffline: boolean;
  read: () => Promise<PollerNetworkState>;
  onChange: (online: boolean, announce: boolean) => void;
  confirmAfterMs?: number;
}) {
  let active = false;
  let offline = initiallyOffline;
  let sawLoss = false;
  let revision = 0;
  let confirmation: ReturnType<typeof setTimeout> | undefined;

  function cancelCheck() {
    revision += 1;
    clearTimeout(confirmation);
    confirmation = undefined;
  }

  function observe(state: PollerNetworkState, confirmed = false) {
    if (!active) {
      return;
    }
    if (state.isConnected === false || state.isInternetReachable === false) {
      if (offline) {
        cancelCheck();
        return;
      }
      if (confirmation !== undefined) {
        return;
      }
      if (!confirmed) {
        revision += 1;
        confirmation = setTimeout(() => {
          confirmation = undefined;
          void check(true);
        }, confirmAfterMs);
        return;
      }
      offline = true;
      sawLoss = true;
      onChange(false, true);
    } else if (state.isConnected || state.isInternetReachable) {
      cancelCheck();
      if (offline) {
        offline = false;
        onChange(true, sawLoss);
        sawLoss = false;
      }
    }
  }

  async function check(confirmed: boolean) {
    revision += 1;
    const request = revision;
    let state: PollerNetworkState;
    try {
      state = await read();
    } catch {
      // A failed lookup says nothing about whether the device is offline.
      return;
    }
    if (request === revision) {
      observe(state, confirmed);
    }
  }

  return {
    event: (state: PollerNetworkState) => observe(state),
    setActive(next: boolean) {
      if (active === next) {
        return;
      }
      active = next;
      cancelCheck();
      sawLoss = false;
      if (active) {
        void check(false);
      }
    },
  };
}
