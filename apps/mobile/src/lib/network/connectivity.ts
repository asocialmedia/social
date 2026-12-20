import { create } from "zustand";

export const useConnectivity = create<{ offline: boolean; restores: number }>(
  () => ({ offline: false, restores: 0 })
);
export function updateConnectivity(online: boolean) {
  const current = useConnectivity.getState();
  if (current.offline === online) {
    useConnectivity.setState({
      offline: !online,
      restores: current.restores + Number(online),
    });
  }
}
