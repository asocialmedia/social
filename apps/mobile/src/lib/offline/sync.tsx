import { useEffect } from "react";
import { AppState } from "react-native";

import { toast } from "@/components/feedback/toast";
import { useSessionContext } from "@/features/auth/state/session";

import { useConnectivity } from "../network/connectivity";
import { usePending, publishPending, readPending } from "./queue";
import { syncPending } from "./replay";

export function OfflineSync() {
  const { user } = useSessionContext();
  const owner = user?.id;
  const offline = useConnectivity((s) => s.offline);
  useEffect(() => {
    if (!owner) {
      return;
    }
    let live = true;
    const active = () => live && !useConnectivity.getState().offline;
    async function sync() {
      if (!owner || !live) {
        return;
      }
      try {
        if (offline) {
          publishPending(owner, readPending(owner));
          return;
        }
        await syncPending(owner, active, (reason) =>
          toast({
            title:
              reason === "expired"
                ? "An offline change expired before it could sync"
                : "An offline change was rejected",
            description: "Check access before trying again.",
            variant: "destructive",
          })
        );
      } catch {
        // Retry after storage becomes available.
      }
    }
    void sync();
    if (offline) {
      return () => {
        live = false;
      };
    }
    const interval = setInterval(() => {
      if (AppState.currentState === "active" && usePending.getState().count) {
        void sync();
      }
    }, 30_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void sync();
      }
    });
    return () => {
      live = false;
      clearInterval(interval);
      sub.remove();
    };
  }, [offline, owner]);
  return null;
}
