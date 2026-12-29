"use client";

import type { UserData } from "@asm/db";
import { Button } from "@asm/ui/shadui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@asm/ui/shadui/popover";
import { Bookmark, LogOut, Settings2 } from "lucide-react";
import Link from "next/link";
import type React from "react";
import { useCallback, useState } from "react";

import { LogoutDialog } from "@/components/layouts/dialogs/logout-dialog";
import UserAvatar from "@/components/layouts/user/user-avatar";
import { useLogout } from "@/hooks/auth/use-logout";
import { useBookmarkCount } from "@/hooks/posts/use-bookmark-count";
import { profilePath } from "@/lib/users/profile-path";
import { cn, formatNumber } from "@/lib/utils";

import { ProfileIdentity } from "./profile-identity";
import { ProfileSummary } from "./profile-summary";

interface UserProfilePopoverProps {
  compact?: boolean;
  userData: UserData;
}

const UserProfilePopover: React.FC<UserProfilePopoverProps> = ({
  compact = false,
  userData,
}) => {
  const {
    closeLogoutDialog,
    handleLogout,
    logoutDialogOpen,
    openLogoutDialog,
  } = useLogout();
  const [open, setOpen] = useState(false);

  const handleOpenChange = useCallback((next: boolean) => setOpen(next), []);

  const handleOpenLogoutDialog = useCallback(() => {
    setOpen(false);
    openLogoutDialog();
  }, [openLogoutDialog]);

  const handleClose = useCallback(() => setOpen(false), []);

  // Shared bookmark-count cache (posts + HN); kept live by the optimistic
  // adjustBookmarkCount updates from every toggle.
  const { data: bookmarkCountData } = useBookmarkCount(undefined, open);

  const profileHref = profilePath(userData.username);
  return (
    <>
      <Popover onOpenChange={handleOpenChange} open={open}>
        <PopoverTrigger asChild>
          {compact ? (
            // No pill-3d-hover here. The trigger only paints the rail's shared
            // soft hover disc (sidebar-icon-hover); the avatar sits on top of it.
            <button
              aria-haspopup="dialog"
              aria-label={`Open profile menu for ${userData.username}`}
              className="sidebar-icon-hover group flex size-10 shrink-0 items-center justify-center rounded-full"
              type="button"
            >
              <UserAvatar
                avatarUrl={userData.avatarUrl}
                className="size-9"
                priority
              />
            </button>
          ) : (
            // The badge sits inline with the name, above the handle, as it did
            // before - putting it beside the whole row made it claim the row's
            // width. It stays INTERACTIVE (its own hover card) even though it
            // is inside the row button: the trigger is a span, not a nested
            // <button>, so the HTML parser never rewrites the tree, and the
            // badge's own click handler stops the click reaching the row so
            // hovering it does not also open the profile menu.
            <button
              aria-haspopup="dialog"
              className="pill-3d-hover group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border-0 px-2 py-2 text-left"
              type="button"
            >
              <ProfileIdentity userData={userData} />
            </button>
          )}
        </PopoverTrigger>

        <PopoverContent
          align="start"
          className="z-50 w-84 overflow-hidden rounded-2xl! p-0"
          // Radix moves focus to the first tabbable child when a popover opens.
          // Here that child is the badge, and Radix's HoverCard opens on focus -
          // so opening this menu immediately popped the badge card on top of it
          // (two panels at once). Keeping focus on the trigger is Radix's
          // documented opt-out and leaves the badge hoverable without opening it.
          onOpenAutoFocus={(event) => event.preventDefault()}
          side="top"
          sideOffset={12}
        >
          <ProfileSummary userData={userData} />
          {/* Actions */}
          <div
            className={cn(
              "mt-4 flex items-center gap-2 px-4",
              // The compact rail adds a Bookmarks row below, so the actions row skips the padding.
              compact ? "" : "pb-4"
            )}
          >
            <Button
              asChild
              className="h-9 flex-1 px-4 py-2 text-sm"
              variant="premium"
            >
              <Link href={profileHref} onClick={handleClose}>
                View Profile
              </Link>
            </Button>
            <Button
              aria-label="Open settings"
              asChild
              className="icon-btn-3d h-9 w-9 shrink-0 rounded-full p-0"
              variant="ghost"
            >
              <Link href="/settings" onClick={handleClose}>
                <Settings2 className="h-4 w-4" />
              </Link>
            </Button>
            <Button
              aria-label="Log out"
              className="icon-btn-3d icon-btn-3d-danger h-9 w-9 shrink-0 rounded-full p-0"
              onClick={handleOpenLogoutDialog}
              variant="ghost"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>

          {/* Keep the compact rail shortcut. */}
          {compact ? (
            <div className="mt-3 px-4 pb-4">
              <Button
                asChild
                className="h-9 w-full px-4 py-2 text-sm"
                variant="premium"
              >
                <Link href="/bookmarks" onClick={handleClose}>
                  <Bookmark className="mr-2 h-4 w-4 shrink-0" />
                  Bookmarks
                  {bookmarkCountData && bookmarkCountData.totalCount > 0 ? (
                    <span className="ml-2 flex h-5 min-w-5 items-center justify-center rounded-full border border-white/40 bg-black/15 px-1 text-[10px] font-semibold text-white tabular-nums">
                      {formatNumber(bookmarkCountData.totalCount)}
                    </span>
                  ) : null}
                </Link>
              </Button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>

      <LogoutDialog
        onCloseAction={closeLogoutDialog}
        onLogoutAction={handleLogout}
        open={logoutDialogOpen}
      />
    </>
  );
};

export default UserProfilePopover;
