"use client";

import { Button } from "@asm/ui/shadui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@asm/ui/shadui/dialog";
import emptyQueue from "@assets/general/notfound.png";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Users, UserRoundCheck, LoaderCircle, Check, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactElement } from "react";
import { useId, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { ORANGE_GRADIENT_CLASS } from "@/components/settings/settings-section-card";
import { useToast } from "@/lib/gooey-toast";

type RequestDecision = "approve" | "decline";
interface RequestPage {
  requests: {
    id: string;
    createdAt: string;
    user: {
      id: string;
      username: string;
      displayName: string;
      avatarUrl: string | null;
    } | null;
  }[];
  nextCursor: string | null;
  total: number;
}

export function useCommunityRequestDecision(slug: string) {
  const client = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({
      requestId,
      decision,
    }: {
      requestId: string;
      decision: RequestDecision;
    }) => {
      const response = await fetch(
        `/api/communities/${slug}/membership-requests/${requestId}`,
        {
          body: JSON.stringify({ decision }),
          headers: { "content-type": "application/json" },
          method: "PATCH",
        }
      );
      const result = (await response.json()) as {
        applied?: boolean;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(result.error ?? "Couldn't review this request");
      }
      return result;
    },
    onError: (error) =>
      toast({
        description: error.message,
        title: "Couldn't review request",
        variant: "destructive",
      }),
    onSettled: () =>
      client.invalidateQueries({
        queryKey: ["community-request-status", slug],
      }),
    onSuccess: (result, variables) => {
      let title = "Request already resolved";
      if (result.applied) {
        title =
          variables.decision === "approve"
            ? "Member approved"
            : "Request declined";
      }
      toast({ title });
      for (const queryKey of [
        ["community-requests", slug],
        ["community-request-status", slug],
        ["community-members", slug],
        ["community", slug],
        ["community-joined"],
        ["communities"],
        ["notifications"],
      ]) {
        void client.invalidateQueries({ queryKey });
      }
    },
  });
}

export function CommunityRequestNotificationActions({
  slug,
  requestId,
}: {
  slug: string;
  requestId: string;
}) {
  const { user } = useSession();
  const decision = useCommunityRequestDecision(slug);
  const status = useQuery({
    queryFn: async () => {
      const response = await fetch(
        `/api/communities/${slug}/membership-requests/${requestId}`,
        { cache: "no-store" }
      );
      if (response.status === 404 || response.status === 403) {
        return { canDecide: false, pending: false };
      }
      if (!response.ok) {
        throw new Error("Couldn't check request status");
      }
      return response.json() as Promise<{
        pending: boolean;
        canDecide: boolean;
      }>;
    },
    queryKey: ["community-request-status", slug, user?.id, requestId],
    staleTime: 0,
  });
  if (status.isPending) {
    return (
      <output className="text-muted-foreground px-4 pb-3 text-xs">
        Checking request…
      </output>
    );
  }
  if (status.isError) {
    return (
      <Button
        variant="ghost"
        onClick={() => {
          void status.refetch();
        }}
      >
        Retry request status
      </Button>
    );
  }
  if (!status.data?.canDecide) {
    return null;
  }
  if (!status.data.pending) {
    return (
      <p className="text-muted-foreground px-4 pb-3 text-xs">
        This request is no longer pending.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2 px-4 pb-3 pl-[4.25rem]">
      <Button
        className="min-h-11"
        size="sm"
        variant="premium"
        disabled={decision.isPending}
        onClick={() => decision.mutate({ decision: "approve", requestId })}
      >
        Accept
      </Button>
      <Button
        className="min-h-11"
        size="sm"
        variant="ghost"
        disabled={decision.isPending}
        onClick={() => decision.mutate({ decision: "decline", requestId })}
      >
        Decline
      </Button>
    </div>
  );
}

export default function CommunityJoinRequests({
  slug,
  openOnLink = true,
  compactOnMobile = false,
  trigger,
}: {
  slug: string;
  openOnLink?: boolean;
  compactOnMobile?: boolean;
  trigger?: ReactElement;
}) {
  const { user } = useSession();
  const descriptionId = useId();
  const search = useSearchParams();
  const [open, setOpen] = useState(
    openOnLink && search.get("requests") === "1"
  );
  const requestsLink = search.get("requests");
  const [previousRequestsLink, setPreviousRequestsLink] =
    useState(requestsLink);
  if (previousRequestsLink !== requestsLink) {
    setPreviousRequestsLink(requestsLink);
    if (openOnLink && requestsLink === "1") {
      setOpen(true);
    }
  }
  const query = useInfiniteQuery({
    getNextPageParam: (page: RequestPage) => page.nextCursor,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const response = await fetch(
        `/api/communities/${slug}/membership-requests${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        throw new Error("Couldn't load join requests");
      }
      return response.json() as Promise<RequestPage>;
    },
    queryKey: ["community-requests", slug, user?.id],
    refetchInterval: open ? 30_000 : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const decision = useCommunityRequestDecision(slug);
  const total = query.data?.pages[0]?.total;
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          void query.refetch();
        }
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button
            className={`text-muted-foreground! hover:text-foreground! h-9 gap-1.5 rounded-full! px-3! py-0! text-xs! leading-4! font-medium! ${compactOnMobile ? "max-xl:min-w-9 max-xl:px-2!" : ""}`}
            variant="premium-neutral"
            size="sm"
          >
            <Users aria-hidden className="size-3.5!" />
            <span className={compactOnMobile ? "max-xl:sr-only" : undefined}>
              Join requests
            </span>
            {total ? (
              <span className="chip-3d-raised min-w-5 rounded-full px-1.5 text-xs tabular-nums">
                {total}
              </span>
            ) : null}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[85dvh] max-w-md flex-col gap-0 overflow-hidden rounded-3xl! p-0"
        aria-describedby={descriptionId}
      >
        <DialogHeader className="border-border/60 flex-row items-center gap-3 border-b py-4 pr-16 pl-5">
          <span
            aria-hidden
            className={`${ORANGE_GRADIENT_CLASS} grid size-10 shrink-0 place-items-center rounded-xl`}
          >
            <UserRoundCheck className="size-5" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-base leading-5 sm:text-lg">
              Join requests
              {total ? (
                <span className="chip-3d-raised inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-medium tabular-nums">
                  {total}
                </span>
              ) : null}
            </DialogTitle>
            <p
              id={descriptionId}
              className="text-muted-foreground mt-0.5 truncate text-sm"
            >
              a/{slug}
            </p>
          </div>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4">
          {query.isLoading && (
            <output className="text-muted-foreground flex min-h-48 items-center justify-center gap-2 text-sm">
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              Loading requests…
            </output>
          )}
          {query.isError && (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 py-8 text-sm"
            >
              Couldn't load requests.
              <Button
                variant="premium-neutral"
                className="h-9 text-sm!"
                onClick={() => {
                  void query.refetch();
                }}
              >
                Retry
              </Button>
            </div>
          )}
          {total === 0 && !query.isError && (
            <output className="flex flex-col items-center px-3 pt-6 pb-8 text-center">
              <Image
                alt=""
                src={emptyQueue}
                width={120}
                height={100}
                className="mb-3 h-24 w-auto object-contain"
                draggable={false}
              />
              <span className="text-base font-semibold">
                No pending requests
              </span>
              <span className="text-muted-foreground mt-1 max-w-64 text-sm leading-5">
                New requests to join will appear here.
              </span>
            </output>
          )}
          <ul className="divide-border/60 divide-y">
            {query.data?.pages
              .flatMap((page) => page.requests)
              .map((request) =>
                request.user ? (
                  <li
                    key={request.id}
                    className="flex flex-wrap items-center gap-3 py-4"
                  >
                    <Link
                      href={`/users/${request.user.username}`}
                      className="flex min-w-32 flex-1 items-center gap-3"
                    >
                      <UserAvatar
                        avatarUrl={request.user.avatarUrl}
                        seed={request.user.id}
                        className="size-10"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">
                          {request.user.displayName || request.user.username}
                        </span>
                        <span className="text-muted-foreground block truncate text-xs">
                          @{request.user.username}
                        </span>
                      </span>
                    </Link>
                    <div className="flex w-full gap-2 min-[480px]:w-auto">
                      <Button
                        className="h-10 flex-1 gap-1.5 rounded-full! px-3! text-xs! min-[480px]:h-9"
                        variant="premium"
                        size="sm"
                        disabled={decision.isPending}
                        onClick={() =>
                          decision.mutate({
                            decision: "approve",
                            requestId: request.id,
                          })
                        }
                      >
                        <Check aria-hidden className="size-3.5!" />
                        Accept
                      </Button>
                      <Button
                        className="h-10 flex-1 gap-1.5 rounded-full! px-3! text-xs! min-[480px]:h-9"
                        variant="premium-neutral"
                        size="sm"
                        disabled={decision.isPending}
                        onClick={() =>
                          decision.mutate({
                            decision: "decline",
                            requestId: request.id,
                          })
                        }
                      >
                        <X aria-hidden className="size-3.5!" />
                        Decline
                      </Button>
                    </div>
                  </li>
                ) : null
              )}
          </ul>
          {query.hasNextPage ? (
            <Button
              className="my-3 min-h-11 w-full text-sm!"
              variant="premium-neutral"
              disabled={query.isFetchingNextPage}
              onClick={() => {
                void query.fetchNextPage();
              }}
            >
              {query.isFetchingNextPage ? "Loading…" : "Load more requests"}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
