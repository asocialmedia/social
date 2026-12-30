import { communityChatFeatureEnabled } from "@asm/messages";

// Match the web release. CI passes an empty string for an unset variable.
export function nativeCommunityChatEnabled(value?: string) {
  return communityChatFeatureEnabled(
    value?.trim() || "true",
    process.env.NODE_ENV
  );
}

export const communityChatUiEnabled = nativeCommunityChatEnabled(
  process.env.EXPO_PUBLIC_COMMUNITY_CHAT_ENABLED
);
