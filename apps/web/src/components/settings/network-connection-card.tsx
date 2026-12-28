import { ShieldAlert, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function NetworkConnectionCard({
  children,
  icon,
  provider,
  description,
  connectionStatus,
  isConnected,
  hasVerifiedEmail,
}: {
  children: ReactNode;
  icon: ReactNode;
  provider: "Bluesky" | "Mastodon";
  description: string;
  connectionStatus: string;
  isConnected: boolean;
  hasVerifiedEmail: boolean;
}) {
  return (
    <div
      id={`settings-${provider.toLowerCase()}-connection`}
      className={cn(
        "network-connection-card relative scroll-mt-24 overflow-hidden rounded-2xl! p-5 text-white sm:p-6",
        provider === "Bluesky"
          ? "network-connection-bluesky"
          : "network-connection-mastodon"
      )}
    >
      <div className="flex flex-col gap-5">
        {/* Header Row */}
        <div className="flex items-start justify-between gap-2 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-white/50 bg-white/20 shadow-[inset_0_1px_2px_rgba(255,255,255,0.6)] backdrop-blur-xs">
              {icon}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-white sm:text-lg">
                  {provider} Connection
                </h3>
                {isConnected && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/40 bg-white/20 px-2 py-0.5 text-xs font-semibold text-white">
                    <Sparkles className="size-3 text-white" /> Linked
                  </span>
                )}
              </div>
              <p className="text-xs text-white/85 sm:text-sm">{description}</p>
            </div>
          </div>

          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold backdrop-blur-xs",
              isConnected
                ? "border border-white/60 bg-white/25 text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.4)]"
                : "border border-white/30 bg-white/10 text-white/80"
            )}
          >
            {connectionStatus}
          </span>
        </div>

        {/* Email Verification Requirement Notice */}
        {!hasVerifiedEmail && (
          <div className="flex items-start gap-2.5 rounded-xl border border-white/30 bg-black/15 p-3 text-white backdrop-blur-xs">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-300" />
            <p className="text-xs text-white/95 sm:text-sm">
              You must verify your email address on asocialmedia before
              connecting an external federated account.
            </p>
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
