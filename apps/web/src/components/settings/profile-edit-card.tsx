import type { ReactNode } from "react";

import {
  AvatarInput,
  BannerInput,
} from "@/components/profile/profile-media-inputs";
import type {
  AvatarInputProps,
  BannerInputProps,
} from "@/components/profile/profile-media-inputs";

import { SettingsCard } from "./settings-section-card";

export function ProfileEditCard({
  avatar,
  banner,
  children,
  id,
}: {
  avatar: AvatarInputProps;
  banner: BannerInputProps;
  children: ReactNode;
  id?: string;
}) {
  return (
    <SettingsCard className="scroll-mt-24 overflow-hidden p-0 sm:p-0" id={id}>
      <BannerInput {...banner} className="h-36 rounded-none border-0 sm:h-44" />
      <div className="flex items-start gap-4 px-4 pb-5 sm:px-6">
        <div className="-mt-14 shrink-0 sm:-mt-18">
          <AvatarInput
            {...avatar}
            className="size-28 ring-4 ring-[hsl(var(--background))] sm:size-36"
            shape="squircle"
            variant="bare"
          />
        </div>
        <div className="min-w-0 flex-1 pt-2 sm:pt-3">{children}</div>
      </div>
    </SettingsCard>
  );
}
