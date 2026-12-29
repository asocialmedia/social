import type { UserData } from "@asm/db";

import UserAvatar from "@/components/layouts/user/user-avatar";
import UserBadge from "@/components/layouts/user/user-badge";

export function ProfileIdentity({
  userData,
  badgeClassName,
}: {
  userData: UserData;
  badgeClassName?: string;
}) {
  return (
    <>
      <UserAvatar avatarUrl={userData.avatarUrl} className="size-10" priority />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="block truncate text-sm font-medium">
            {userData.displayName || userData.username}
          </span>
          <UserBadge
            badge={userData.badge}
            className={badgeClassName}
            badges={userData.badges}
            communityRoles={userData.communityMemberships}
          />
        </span>
        <span className="text-muted-foreground block truncate text-xs">
          @{userData.username}
        </span>
      </span>
    </>
  );
}
