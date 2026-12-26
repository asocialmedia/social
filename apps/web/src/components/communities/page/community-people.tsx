"use client";

import type { CommunityData } from "@asm/db";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@asm/ui/shadui/dropdown-menu";
import { Fragment, useCallback, useState } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { useSetMemberRoleMutation } from "@/communities/mutations";
import RowBannerWash from "@/components/layouts/shell/row-banner-wash";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { SafetyDialog } from "@/components/safety-dialog";
import {
  useCommunityMembersQuery,
  useCommunityRoster,
} from "@/lib/communities/client";
import type {
  AssignableCommunityRole,
  CommunityMemberRow,
} from "@/lib/communities/client";
import { useToast } from "@/lib/gooey-toast";
import { profilePath } from "@/lib/users/profile-path";

import CommunityRoleBadge, {
  isCommunityBadgedRole,
} from "../card/community-role-badge";
import CommunityJoinRequests from "./community-join-requests";
import { CommunityTopMembers } from "./community-top-members";

// How many names the card shows before "Show more". The rest are already in
// the response (the query asks for the roster page size), so expanding is a
// client-side reveal rather than a second round trip.
const VISIBLE_LIMIT = 10;

// Order the roster by role, then join date: owner, moderators, members. The
// API already sorts this way; re-sorting here keeps the grouping correct even
// if a caller hands the component a differently-ordered page.
const ROLE_RANK: Record<string, number> = {
  MEMBER: 2,
  MODERATOR: 1,
  OWNER: 0,
  PARTICIPANT: 3,
};

function byRoleThenAge(a: CommunityMemberRow, b: CommunityMemberRow): number {
  const rank = (ROLE_RANK[a.role] ?? 9) - (ROLE_RANK[b.role] ?? 9);
  if (rank !== 0) {
    return rank;
  }
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

function groupLabel(role: string): string | null {
  if (role === "OWNER") {
    return "Owner";
  }
  if (role === "MODERATOR") {
    return "Moderators";
  }
  if (role === "MEMBER") {
    return "Members";
  }
  if (role === "PARTICIPANT") {
    return "Participants";
  }
  return null;
}

// One member row. The role menu only appears for someone the acting viewer may
// actually re-role, so a plain member sees a plain list.
function PersonRow({
  canAppointModerator,
  canManage,
  member,
  onRoleChange,
  onSelf,
}: {
  canAppointModerator: boolean;
  canManage: boolean;
  member: CommunityMemberRow;
  onRoleChange: (
    userId: string,
    role: AssignableCommunityRole,
    message: string
  ) => void;
  onSelf: boolean;
}) {
  const { user } = useSession();
  const [safety, setSafety] = useState<"block" | "report" | null>(null);
  const isPending = member.status === "PENDING";
  const nextRole: AssignableCommunityRole =
    member.role === "PARTICIPANT" ? "MEMBER" : "PARTICIPANT";
  const nextRoleMessage =
    nextRole === "MEMBER" ? "Promoted to member" : "Moved to participant";
  const editable =
    canManage && member.role !== "OWNER" && !onSelf && !isPending;

  return (
    <li className="group/person relative overflow-hidden rounded-xl">
      {/* The member's header image washed into the row, same treatment as the
          home rail's suggestion rows. Background layer; the content below is
          relative so it sits on top. */}
      <RowBannerWash bannerUrl={member.user.bannerUrl} />
      {/* Hover tint as its own layer ABOVE the wash and BELOW the content: a
          background on the row itself would paint the banner out entirely. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-colors group-hover/person:bg-[hsl(var(--muted)/0.55)]"
      />

      <div className="relative flex items-center gap-2.5 px-2.5 py-2">
        <a className="shrink-0" href={profilePath(member.user.username)}>
          <UserAvatar
            avatarUrl={member.user.avatarUrl}
            className="size-7"
            seed={member.user.id}
          />
        </a>

        <a
          className="min-w-0 flex-1 text-xs font-medium hover:underline"
          href={profilePath(member.user.username)}
        >
          <span className="flex items-center gap-1.5">
            <span className="text-foreground truncate">
              {member.user.displayName || member.user.username}
            </span>
            {isCommunityBadgedRole(member.role) ? (
              <CommunityRoleBadge roleValue={member.role} />
            ) : null}
          </span>
          <span className="text-muted-foreground block truncate">
            @{member.user.username}
          </span>
        </a>

        {user && !onSelf ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                aria-label={`Actions for ${member.user.username}`}
                className="text-muted-foreground hover:text-foreground shrink-0 text-[11px] font-medium transition-colors [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/person:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
                type="button"
              >
                {editable ? "Manage" : "More"}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {editable && canAppointModerator ? (
                <DropdownMenuItem
                  onClick={() =>
                    onRoleChange(
                      member.user.id,
                      "MODERATOR",
                      "Promoted to moderator"
                    )
                  }
                >
                  Make moderator
                </DropdownMenuItem>
              ) : null}
              {editable ? (
                <DropdownMenuItem
                  onClick={() =>
                    onRoleChange(member.user.id, nextRole, nextRoleMessage)
                  }
                >
                  {nextRole === "MEMBER" ? "Make member" : "Remove member role"}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setSafety("report")}>
                Report account
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSafety("block")}>
                Block account
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {safety ? (
        <SafetyDialog
          close={() => setSafety(null)}
          block={safety === "block"}
          target={{
            kind: "account",
            id: member.user.id,
            authorId: member.user.id,
            label: `@${member.user.username}`,
            account: member.user,
          }}
        />
      ) : null}
    </li>
  );
}

// The community roster: who founded it, who moderates it, and who belongs.
//
// Moderation lives here rather than in a separate panel because the roster is
// already ordered by role - promoting and demoting belongs on the list that
// shows the roles. Join requests button appears only where they exist, which
// is restricted and private communities; a public community approves everyone
// on join, so there is nothing to review.
export function CommunityPeople({
  canModerate,
  communityId,
  communityType,
  rail = false,
  slug,
}: {
  canModerate: boolean;
  communityId: string;
  rail?: boolean;
  communityType: CommunityData["type"];
  slug: string;
}) {
  const { user } = useSession();
  const { toast } = useToast();
  const [ranked, setRanked] = useState(false);
  const [showAll, setShowAll] = useState(false);

  // Public communities never hold pending members, so the requests view is
  // offered only where approval actually gates entry.
  const supportsJoinRequests = communityType !== "PUBLIC";

  const roster = useCommunityRoster(rail ? slug : "");
  const card = useCommunityMembersQuery(rail ? "" : slug, {
    // Moderators see the FULL roster, including plain participants, so a new
    // joiner is visible to the owner the moment they join. Everyone else gets
    // only badged roles: participants are the default state, so listing every
    // joiner would bury the people who actually hold a role.
    badged: !canModerate,
    // The roster page size, so "Show more" reveals what is already loaded.
    limit: 50,
    // Pending and active are separate lists; the route ignores pending unless
    // the caller can moderate.
    pending: false,
  });
  const loadLabel = roster.isError ? "Retry" : "Load more members";
  const membersQuery = rail ? roster : card;
  const roleMutation = useSetMemberRoleMutation(slug);

  const handleRoleChange = useCallback(
    (userId: string, role: AssignableCommunityRole, message: string) => {
      roleMutation.mutate(
        { communityId, role, userId },
        {
          onSuccess: () =>
            toast({ description: message, title: "Role updated" }),
        }
      );
    },
    [communityId, roleMutation, toast]
  );

  const members = membersQuery.data?.members ?? [];
  const actorRole = membersQuery.data?.membership?.role;
  const isOwner = actorRole === "OWNER";
  const canManageRoles = canModerate;

  const ordered = [...members].toSorted(byRoleThenAge);
  const visible = rail || showAll ? ordered : ordered.slice(0, VISIBLE_LIMIT);
  const hiddenCount = ordered.length - visible.length;

  let body: React.ReactNode;
  if (membersQuery.isLoading) {
    body = (
      <div className="flex flex-col gap-2 px-1.5 py-1">
        {Array.from({ length: 4 }).map((_, index) => (
          <div className="flex items-center gap-2.5" key={`person-sk-${index}`}>
            <div className="bg-muted size-7 shrink-0 animate-pulse rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="bg-muted h-3 w-24 animate-pulse rounded" />
              <div className="bg-muted h-2.5 w-16 animate-pulse rounded" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (ordered.length === 0) {
    body = (
      <p className="text-muted-foreground px-1.5 py-1 text-xs">
        No members yet
      </p>
    );
  } else {
    body = (
      <ul className="flex flex-col gap-0.5">
        {visible.map((member, index) => {
          const label = groupLabel(member.role);
          const previous = visible[index - 1];
          const showGroupLabel =
            label !== null &&
            (!previous || groupLabel(previous.role) !== label);
          return (
            <Fragment key={member.user.id}>
              {showGroupLabel ? (
                <li className="text-muted-foreground px-1.5 pt-2 pb-0.5 text-[10px] font-semibold tracking-wide uppercase">
                  {label}
                </li>
              ) : null}
              <PersonRow
                canAppointModerator={isOwner}
                canManage={canManageRoles}
                member={member}
                onRoleChange={handleRoleChange}
                onSelf={member.user.id === user?.id}
              />
            </Fragment>
          );
        })}
      </ul>
    );
  }

  return (
    <section className={rail ? "px-3 pb-4" : "sidebar-subcard rounded-2xl p-2"}>
      <div
        className={
          rail
            ? "bg-background border-border/60 sticky top-0 z-10 mb-2 flex h-16 items-center gap-2 border-b px-1.5"
            : "flex items-center gap-2 px-1.5 pt-1.5 pb-1"
        }
      >
        <h2 className="text-foreground flex-1 text-sm font-semibold">People</h2>
        {canModerate && supportsJoinRequests ? (
          <CommunityJoinRequests slug={slug} openOnLink={false} />
        ) : null}
      </div>

      {!rail && (
        <div className="segmented-3d relative mb-2 grid grid-cols-2 rounded-xl! p-1">
          <span
            aria-hidden="true"
            className="btn-3d-surface pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] rounded-lg! transition-transform duration-200 ease-out"
            style={{
              transform: ranked ? "translateX(100%)" : "translateX(0%)",
            }}
          />
          {[false, true].map((top) => (
            <button
              key={String(top)}
              type="button"
              aria-pressed={ranked === top}
              className={`relative z-10 cursor-pointer rounded-lg! py-1.5 text-xs transition-colors ${ranked === top ? "text-foreground font-semibold" : "text-muted-foreground hover:text-foreground font-medium"}`}
              onClick={() => setRanked(top)}
            >
              {top ? "Top by aura" : "By role"}
            </button>
          ))}
        </div>
      )}
      {ranked && !rail ? <CommunityTopMembers slug={slug} /> : body}

      {rail && (roster.hasNextPage || roster.isError) ? (
        <button
          className="btn-3d-surface mt-2 min-h-10 w-full rounded-full text-xs font-medium"
          type="button"
          disabled={roster.isFetching}
          onClick={() =>
            roster.hasNextPage ? roster.fetchNextPage() : roster.refetch()
          }
        >
          {roster.isFetching ? "Loading…" : loadLabel}
        </button>
      ) : null}
      {!ranked && hiddenCount > 0 ? (
        <button
          className="text-muted-foreground hover:text-foreground mt-0.5 w-full px-1.5 py-1.5 text-left text-[11px] font-medium transition-colors hover:underline"
          onClick={() => setShowAll(true)}
          type="button"
        >
          Show more ({hiddenCount})
        </button>
      ) : null}
    </section>
  );
}
