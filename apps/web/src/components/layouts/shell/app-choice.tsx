"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import { Globe, Smartphone } from "lucide-react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { ANDROID_PACKAGE, appChoiceLink } from "./app-choice-link";

const dismissalKey = "asm-app-choice-dismissed";
interface RelatedAppsNavigator extends Navigator {
  getInstalledRelatedApps?: () => Promise<{ platform: string; id?: string }[]>;
}

export function AppChoice() {
  const pathname = usePathname();
  const [href, setHref] = useState<string | null>(null);
  const launchRequested = useRef(false);
  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const browser: RelatedAppsNavigator = navigator;
        if (
          pathname !== window.location.pathname ||
          !browser.getInstalledRelatedApps ||
          window.self !== window.top ||
          sessionStorage.getItem(dismissalKey) ||
          window.matchMedia("(display-mode: standalone)").matches
        ) {
          return;
        }
        const link = appChoiceLink(new URL(window.location.href));
        if (!link) {
          return;
        }
        const apps = await browser.getInstalledRelatedApps();
        if (
          active &&
          apps.some(
            (app) => app.platform === "play" && app.id === ANDROID_PACKAGE
          ) &&
          !document.querySelector('[role="dialog"][data-state="open"]')
        ) {
          setHref(link);
        }
      } catch {
        // Private browsing and unavailable installation checks leave the web page usable.
      }
    }
    void check();
    return () => {
      active = false;
    };
  }, [pathname]);
  const dismiss = useCallback(() => {
    launchRequested.current = false;
    setHref(null);
    try {
      sessionStorage.setItem(dismissalKey, "1");
    } catch {
      // Storage can be disabled.
    }
  }, []);

  useEffect(() => {
    if (!href) {
      return;
    }
    // Keep the anchor intact for Android's default click action. If the browser
    // blocks the launch, leave both choices available for another tap.
    function onVisibilityChange() {
      if (document.hidden && launchRequested.current) {
        dismiss();
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [dismiss, href]);
  return (
    <Dialog
      open={Boolean(href)}
      onOpenChange={(open) => {
        if (!open) {
          dismiss();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="data-[state=open]:slide-in-from-bottom-5 data-[state=closed]:slide-out-to-bottom-5 top-auto! bottom-[max(0.75rem,env(safe-area-inset-bottom))] max-w-sm origin-bottom translate-y-0! gap-5 rounded-3xl! p-5"
      >
        <div className="flex items-center gap-3">
          <Image
            src="/favicon/android-chrome-192x192.png"
            width={56}
            height={56}
            unoptimized
            alt=""
            className="size-14 shrink-0 rounded-2xl"
          />
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-lg leading-tight font-semibold">
              Open in asocialmedia?
            </DialogTitle>
            <DialogDescription className="text-sm">
              Pick up where you left off in the app or stay here in your
              browser.
            </DialogDescription>
          </div>
        </div>
        <div className="flex flex-col gap-2.5">
          <Button asChild variant="premium" className="h-12 gap-2 text-sm">
            <a
              href={href ?? undefined}
              onClick={(event) => {
                const current = appChoiceLink(new URL(window.location.href));
                if (!current) {
                  event.preventDefault();
                  dismiss();
                  return;
                }
                event.currentTarget.href = current;
                launchRequested.current = true;
              }}
            >
              <Smartphone size={18} />
              Continue in app
            </a>
          </Button>
          <Button
            type="button"
            variant="premium-neutral"
            className="h-12 gap-2 text-sm"
            onClick={dismiss}
          >
            <Globe size={18} />
            Continue on web
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
