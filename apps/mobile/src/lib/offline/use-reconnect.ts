import { useEffect, useRef } from "react";

import { useConnectivity } from "../network/connectivity";

export function useReconnect(reload: () => unknown) {
  const restores = useConnectivity((state) => state.restores);
  const last = useRef(restores);
  useEffect(() => {
    if (last.current === restores) {
      return;
    }
    last.current = restores;
    void reload();
  }, [restores, reload]);
}
