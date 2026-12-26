"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@asm/ui/shadui/dialog";
import {
  Loader2,
  Globe2,
  LogOut,
  MonitorSmartphone,
  Smartphone,
  Monitor,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { LoadingButton } from "@/components/auth/fields/loading-button";
import {
  ORANGE_GRADIENT_CLASS,
  SettingsCard,
  SettingsCardHeading,
} from "@/components/settings/settings-section-card";
import { useToast } from "@/lib/gooey-toast";
import { cn } from "@/lib/utils";

import {
  getSessionLocation,
  hasSessionRefresh,
  isSecuritySession,
  sessionClientLabel,
  sessionDeviceLabel,
} from "./security-session-utils";
import type { SecuritySession } from "./security-session-utils";

type RevokeAction = "all" | "other-sessions" | "single";

const SESSION_REQUEST_TIMEOUT_MS = 10_000;

function normalizeSession(value: unknown): SecuritySession | null {
  if (!isSecuritySession(value)) {
    return null;
  }
  return {
    ...value,
    city: value.city ?? null,
    country: value.country ?? null,
    ipAddress: value.ipAddress ?? null,
    userAgent: value.userAgent ?? null,
  };
}

async function listSecuritySessions(): Promise<SecuritySession[]> {
  let response: Response;
  try {
    response = await fetch("/api/security/sessions", {
      credentials: "include",
      signal: AbortSignal.timeout(SESSION_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        "Loading sessions took too long. Check your connection and try again.",
        { cause: error }
      );
    }
    throw error;
  }
  if (!response.ok) {
    throw new Error("Couldn’t load your active sessions. Please try again.");
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data)) {
    throw new TypeError("Unexpected session response");
  }
  return data
    .map(normalizeSession)
    .filter((session): session is SecuritySession => session !== null)
    .toSorted(
      (firstSession, secondSession) =>
        Number(Boolean(secondSession.current)) -
          Number(Boolean(firstSession.current)) ||
        new Date(secondSession.updatedAt).getTime() -
          new Date(firstSession.updatedAt).getTime()
    );
}

async function revokeAuthSessions(
  action: RevokeAction,
  session?: Pick<SecuritySession, "id">
): Promise<void> {
  const response = await fetch("/api/security/sessions", {
    body: JSON.stringify({
      action,
      ...(session ? { sessionId: session.id } : {}),
    }),
    credentials: "include",
    headers: { "content-type": "application/json" },
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(
      response.status === 403
        ? "For your protection, sign in again before managing sessions."
        : "Couldn’t update your sessions. Please try again."
    );
  }
}

function formatSessionDate(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function getRevokeCopy(action: RevokeAction): {
  confirm: string;
  description: string;
  title: string;
} {
  if (action === "all") {
    return {
      confirm: "Sign out everywhere",
      description:
        "This ends every active session, including this one. You’ll need to sign in again on all devices.",
      title: "Sign out everywhere?",
    };
  }
  if (action === "other-sessions") {
    return {
      confirm: "Sign out other sessions",
      description:
        "This ends all other browser and app sessions and keeps this session signed in.",
      title: "Sign out other sessions?",
    };
  }
  return {
    confirm: "Sign out session",
    description:
      "This sign-in will end. Other browser profiles and app sign-ins stay active.",
    title: "Sign out this session?",
  };
}

export default function SecuritySessionsCard({
  currentSessionId,
}: {
  currentSessionId: string;
}) {
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SecuritySession[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isRevoking, setIsRevoking] = useState(false);
  const [revokeAction, setRevokeAction] = useState<RevokeAction>("single");
  const [selectedSession, setSelectedSession] = useState<SecuritySession>();

  const refreshSessions = useCallback(async () => {
    setIsLoading(true);
    try {
      setSessions(await listSecuritySessions());
    } catch (error) {
      toast({
        description:
          error instanceof Error
            ? error.message
            : "Couldn’t load your active sessions. Please try again.",
        title: "Couldn’t load sessions",
        variant: "destructive",
      });
    }
    setIsLoading(false);
  }, [toast]);

  useEffect(() => {
    // Deferred a tick so the initial fetch isn't a synchronous setState in the
    // effect body (hydration-safe under React Compiler).
    const refreshTimer = window.setTimeout(() => {
      void refreshSessions();
    }, 0);
    return () => window.clearTimeout(refreshTimer);
  }, [refreshSessions]);

  function openRevokeDialog(action: RevokeAction, session?: SecuritySession) {
    if (
      isLoading ||
      (action === "all" && sessions.length === 0) ||
      (action === "other-sessions" && sessions.length < 2)
    ) {
      return;
    }
    setRevokeAction(action);
    setSelectedSession(session);
    setIsDialogOpen(true);
  }

  async function confirmRevoke() {
    if (revokeAction === "single" && !selectedSession) {
      return;
    }
    setIsRevoking(true);
    try {
      await revokeAuthSessions(revokeAction, selectedSession);
      const revokesCurrentSession =
        revokeAction === "all" || selectedSession?.id === currentSessionId;
      if (revokesCurrentSession) {
        window.location.assign("/login");
        return;
      }
      setIsDialogOpen(false);
      await refreshSessions();
      toast({
        description:
          revokeAction === "other-sessions"
            ? "Other sessions have been signed out."
            : "That session has been signed out.",
        title: "Sessions updated",
      });
    } catch (error) {
      toast({
        description:
          error instanceof Error
            ? error.message
            : "Couldn’t update your sessions. Please try again.",
        title: "Couldn’t update sessions",
        variant: "destructive",
      });
    }
    setIsRevoking(false);
  }

  const revokeCopy = getRevokeCopy(revokeAction);

  return (
    <SettingsCard
      className="flex h-full scroll-mt-24 flex-col"
      id="settings-sessions"
    >
      <div className="flex items-start justify-between gap-4">
        <SettingsCardHeading
          description="Up to three sign-ins across browsers and apps. A new sign-in ends the oldest session when the limit is reached."
          icon={MonitorSmartphone}
          title="Active sessions"
        />
        <Button
          className="h-9 shrink-0 px-3.5 text-xs font-medium"
          onClick={() => {
            if (isLoading) {
              return;
            }
            void refreshSessions();
          }}
          type="button"
          variant="surface"
        >
          Refresh
        </Button>
      </div>

      {isLoading ? (
        <div className="text-muted-foreground mt-4 flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Loading signed-in devices…
        </div>
      ) : null}
      {!isLoading && sessions.length === 0 ? (
        <p className="text-muted-foreground mt-4 text-sm">
          No active sessions were found. Refresh the page after your next
          sign-in.
        </p>
      ) : null}
      {!isLoading && sessions.length > 0 ? (
        <div className="mt-4 space-y-2">
          {sessions.map((session) => {
            const isCurrentSession =
              session.current ?? session.id === currentSessionId;
            const clientLabel = sessionClientLabel(session.userAgent);
            let DeviceIcon = MonitorSmartphone;
            if (clientLabel.startsWith("Web")) {
              DeviceIcon = Monitor;
            } else if (/^(?:Android|iOS|App)/.test(clientLabel)) {
              DeviceIcon = Smartphone;
            }

            return (
              <div
                className={cn(
                  "flex flex-wrap items-start gap-3 rounded-xl p-3.5",
                  isCurrentSession ? "well-3d-current" : "well-3d"
                )}
                key={session.id}
              >
                <span className="chip-3d-raised flex size-9 shrink-0 items-center justify-center rounded-lg">
                  <DeviceIcon className="text-muted-foreground size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">
                      {sessionDeviceLabel(session.userAgent)}
                    </p>
                    {isCurrentSession ? (
                      <span className="chip-3d-current inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-orange-400"
                        />
                        Current session
                      </span>
                    ) : null}
                  </div>
                  <div className="text-muted-foreground mt-1 space-y-0.5 text-xs">
                    <p>{clientLabel}</p>
                    <p className="flex items-center gap-1.5">
                      <Globe2 className="size-3" />
                      {getSessionLocation(
                        session.country,
                        session.city ?? null
                      )}
                    </p>
                    <p>Signed in {formatSessionDate(session.createdAt)}</p>
                    {hasSessionRefresh(session.createdAt, session.updatedAt) ? (
                      <p>
                        Session refreshed {formatSessionDate(session.updatedAt)}
                      </p>
                    ) : null}
                  </div>
                </div>
                <Button
                  className="h-8 shrink-0 px-3 text-xs font-medium"
                  onClick={() => openRevokeDialog("single", session)}
                  type="button"
                  variant="danger-clean"
                >
                  <LogOut className="size-3.5" />
                  {isCurrentSession ? "Sign out" : "End session"}
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap justify-end gap-2 pt-4">
        <Button
          className="h-9 px-4 text-xs font-medium"
          onClick={() => openRevokeDialog("other-sessions")}
          type="button"
          variant="surface"
        >
          Sign out other sessions
        </Button>
        <Button
          className="h-9 px-4 text-xs font-semibold"
          onClick={() => openRevokeDialog("all")}
          type="button"
          variant="danger-clean"
        >
          <ShieldAlert className="size-4" />
          Sign out everywhere
        </Button>
      </div>

      <Dialog onOpenChange={setIsDialogOpen} open={isDialogOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-[420px] gap-0 overflow-hidden rounded-2xl! p-0">
          <DialogHeader className="border-border/60 gap-0 border-b px-4 pt-4 pb-4 text-left">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <div
                className={cn(
                  "flex size-8 items-center justify-center rounded-lg",
                  ORANGE_GRADIENT_CLASS
                )}
              >
                <ShieldAlert className="size-4" />
              </div>
              {revokeCopy.title}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground mt-2 text-sm leading-relaxed">
              {revokeCopy.description}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="border-border/60 flex-row justify-end gap-2 border-t px-4 py-3 sm:space-x-0">
            <Button
              className="h-9 px-4 text-xs font-medium"
              disabled={isRevoking}
              onClick={() => setIsDialogOpen(false)}
              type="button"
              variant="surface"
            >
              Cancel
            </Button>
            <LoadingButton
              className="h-9 rounded-full px-4 text-sm"
              loading={isRevoking}
              onClick={() => {
                void confirmRevoke();
              }}
              type="button"
              variant="premium"
            >
              {revokeCopy.confirm}
            </LoadingButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}
