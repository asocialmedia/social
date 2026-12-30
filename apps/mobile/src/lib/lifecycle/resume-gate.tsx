import {
  useGlobalSearchParams,
  usePathname,
  useRootNavigationState,
  useRouter,
} from "expo-router";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

import { saveResumeRoute, resumableQuery } from "@/lib/lifecycle/app-resume";
import type { ResumeState } from "@/lib/lifecycle/app-resume";
import { useStartupPresented } from "@/lib/lifecycle/startup-context";

import { resumeHref, startupDestination } from "./startup";

// Keep Home beneath the restored destination and release startup only when
// the navigator commits that route. Incoming deep links take precedence.
export function ResumeGate({
  onReady,
  resume,
}: {
  onReady: () => void;
  resume: ResumeState | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const navigation = useRootNavigationState();
  const destination = useRef<string | null>(null);
  useEffect(() => {
    if (!navigation?.key) {
      return;
    }
    if (destination.current === null) {
      destination.current = startupDestination(pathname, resume);
      if (resume && destination.current !== pathname) {
        try {
          router.navigate(resumeHref(resume) as "/");
        } catch {
          onReady();
          return;
        }
      }
    }
    if (pathname === destination.current) {
      onReady();
      return;
    }
    const timer = setTimeout(onReady, 2500);
    return () => clearTimeout(timer);
  }, [navigation?.key, onReady, pathname, resume, router]);
  return null;
}

// Never persist the temporary Home route while restoration is in progress.
export function ResumeSaver() {
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const serializedParams = JSON.stringify(resumableQuery(params));
  const presented = useStartupPresented();
  useEffect(() => {
    if (presented) {
      const query = JSON.parse(serializedParams) as Record<string, string>;
      void saveResumeRoute(pathname, query);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state !== "active") {
          void saveResumeRoute(pathname, query);
        }
      });
      return () => subscription.remove();
    }
  }, [pathname, presented, serializedParams]);
  return null;
}
