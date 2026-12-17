"use client";

import { debugLog } from "@asm/config/debug";
import { Button } from "@asm/ui/shadui/button";
import dynamic from "next/dynamic";
import type React from "react";
import { useCallback } from "react";

import { useSession } from "@/app/(main)/session-provider";
import { ErrorBoundary } from "@/components/misc/error-boundary";

const ClientFollowButton = dynamic(
  () => import("./client/client-follow-button"),
  {
    loading: () => (
      <Button className="bg-secondary/50 h-8 w-20 animate-pulse rounded-md" />
    ),
    ssr: false,
  }
);

interface FollowButtonProps {
  menu?: boolean;
  className?: string;
  initialState: {
    followers: number;
    isFollowedByUser: boolean;
  };
  onFollowed?: () => void;
  userId: string;
}

const WrappedClientFollowButton: React.FC<FollowButtonProps> = (props) => {
  const { user } = useSession();
  const handleBoundaryReset = useCallback(() => {
    debugLog.component("Follow button error boundary reset:", props.userId);
  }, [props.userId]);

  if (!user) {
    return null;
  }
  return (
    <ErrorBoundary onReset={handleBoundaryReset}>
      <ClientFollowButton {...props} />
    </ErrorBoundary>
  );
};

const FollowButton: React.FC<FollowButtonProps> = ({
  userId,
  initialState,
  className,
  menu,
  onFollowed,
}) => (
  <WrappedClientFollowButton
    className={className}
    menu={menu}
    initialState={initialState}
    onFollowed={onFollowed}
    userId={userId}
  />
);

FollowButton.displayName = "FollowButton";

export default FollowButton;

export function preloadFollowButton() {
  import("./client/client-follow-button");
}
