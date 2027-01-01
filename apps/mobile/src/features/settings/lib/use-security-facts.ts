import { useCallback, useEffect, useState } from "react";

import { authClient } from "@/features/auth/lib/auth-client";
import { getApiBaseUrl } from "@/lib/network/api-env";

import { fetchSecurityState } from "./security-api";
import type { SecurityState } from "./security-api";

export function useSecurityFacts(owner: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    owner: string;
    attempt: number;
    data: SecurityState | null;
  } | null>(null);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!owner) {
      return;
    }
    let cancelled = false;
    const read = async () =>
      fetchSecurityState({
        apiBase: getApiBaseUrl(),
        cookie: (await authClient.getCookie()) ?? "",
      });
    const load = async () => {
      const data = await read().catch(() => null);
      if (!cancelled) {
        // A failed background refresh must not unmount a usable security tab.
        setResult((previous) =>
          !data && previous?.owner === owner && previous.data
            ? previous
            : { owner, attempt, data }
        );
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [owner, attempt]);

  const current = result?.owner === owner ? result : null;
  return {
    data: current?.data ?? null,
    failed: current?.attempt === attempt && !current.data,
    reload,
  };
}
