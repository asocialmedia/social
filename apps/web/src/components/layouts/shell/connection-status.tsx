"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Wifi, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";

export function ConnectionStatus() {
  const client = useQueryClient();
  const [state, setState] = useState<"offline" | "restored" | "hidden">(
    "hidden"
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function lost() {
      clearTimeout(timer);
      setState("offline");
    }
    function restored() {
      clearTimeout(timer);
      setState("restored");
      void client.refetchQueries(
        { type: "active", stale: true },
        { cancelRefetch: false }
      );
      timer = setTimeout(() => setState("hidden"), 2400);
    }
    if (window.navigator.onLine === false) {
      lost();
    }
    window.addEventListener("offline", lost);
    window.addEventListener("online", restored);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", restored);
    };
  }, [client]);
  return (
    <output
      aria-live="polite"
      className={`pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-[100] flex justify-center motion-safe:transition-all motion-safe:duration-300 ${state === "hidden" ? "-translate-y-16 opacity-0" : "translate-y-0 opacity-100"}`}
    >
      <span className="panel-3d flex items-center gap-2 rounded-full! px-4 py-2 text-sm font-medium">
        {state === "offline" ? (
          <>
            <WifiOff size={16} aria-hidden />
            Offline · Showing saved content
          </>
        ) : null}
        {state === "restored" ? (
          <>
            <Wifi size={16} aria-hidden />
            Back online
          </>
        ) : null}
      </span>
    </output>
  );
}
