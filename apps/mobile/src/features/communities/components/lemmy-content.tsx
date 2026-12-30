import type { LemmyCommunity } from "@asm/protocols/contracts";
import { lemmyMarkdown } from "@asm/protocols/contracts";
import { useCommunityImage } from "@asm/ui/hooks/use-community-image";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ImageStyle } from "react-native";

import { authClient } from "@/features/auth/lib/auth-client";
import { useSessionContext } from "@/features/auth/state/session";
import { LemmyIcon } from "@/features/feed/components/lemmy-icon";
import { hostLabel } from "@/features/home/components/profile-utils";
import {
  SettingsButton,
  SettingsCard,
} from "@/features/settings/components/settings-ui";
import { openExternalUrl } from "@/lib/interaction/open-url";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import { lemmyImageSource } from "../lib/lemmy";

export function LemmyImage({
  path,
  explicit,
  style,
  label,
  contain = false,
}: {
  path: string | null;
  explicit: boolean;
  style: ImageStyle;
  label?: string;
  contain?: boolean;
}) {
  const image = useCommunityImage(path);
  const { user, isPending } = useSessionContext();
  const viewer = user?.id;
  const [session, setSession] = useState<{ viewer: string; cookie: string }>();
  const cookie =
    viewer && viewer === session?.viewer ? session.cookie : undefined;
  useEffect(() => {
    if (!viewer || !path) {
      return;
    }
    let active = true;
    void (async () => {
      try {
        const current = await authClient.getCookie();
        if (active) {
          setSession({ viewer, cookie: current });
        }
      } catch {
        // Private previews stay hidden when the session is unavailable.
      }
    })();
    return () => {
      active = false;
    };
  }, [viewer, path]);
  const source = lemmyImageSource(path, getApiBaseUrl(), cookie);
  if (
    !source ||
    isPending ||
    ((viewer || explicit) && !cookie) ||
    image.failed
  ) {
    return null;
  }
  return (
    <Image
      accessibilityLabel={label}
      cachePolicy="none"
      contentFit={contain ? "contain" : "cover"}
      onError={image.handleError}
      recyclingKey={source.uri}
      source={source}
      style={style}
    />
  );
}

export function LemmyAvatar({
  community,
  size,
  hide = false,
}: {
  community: LemmyCommunity;
  size: number;
  hide?: boolean;
}) {
  const { theme } = useAppTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${community.title} community`}
      className="items-center justify-center overflow-hidden rounded-xl"
      style={{ backgroundColor: theme.cardBg, width: size, height: size }}
    >
      <LemmyIcon size={size / 2} />
      <LemmyImage
        path={hide ? null : community.icon}
        explicit={community.nsfw}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function LemmyText({
  text,
  preview = false,
}: {
  text: string;
  preview?: boolean;
}) {
  const { theme } = useAppTheme();
  return (
    <Text
      className="font-sofiaProSoft text-[14px] leading-[23px] sm:text-[15px]"
      style={{ color: preview ? theme.dividerText : theme.inputText }}
      numberOfLines={preview ? 3 : undefined}
      selectable={!preview}
    >
      {lemmyMarkdown(preview ? text.slice(0, 400) : text).map((span, index) => {
        const href = !preview && span.href;
        if (href) {
          return (
            <Text
              accessibilityRole="link"
              className="font-sofiaProSoftMed text-orange-500 underline"
              key={index}
              onPress={() => {
                void openExternalUrl(href);
              }}
            >
              {span.text}
              {span.text === href ? "" : ` (${hostLabel(href)})`}
            </Text>
          );
        }
        return (
          <Text
            key={index}
            style={[
              (span.style === "bold" || span.style === "heading") && {
                fontFamily: "SofiaProBold",
              },
              span.style === "heading" && { fontSize: 18 },
              span.style === "code" && {
                fontFamily: "monospace",
                backgroundColor: theme.backgroundAlt,
              },
              span.style === "italic" && { fontStyle: "italic" },
              span.style === "quote" && {
                color: theme.dividerText,
                fontStyle: "italic",
              },
            ]}
          >
            {span.text}
          </Text>
        );
      })}
    </Text>
  );
}

export function LemmyMatureNotice({
  children,
  mature,
  header,
}: {
  children: ReactNode;
  header?: ReactNode;
  mature: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const { theme } = useAppTheme();
  if (!mature || confirmed) {
    return children;
  }
  return (
    <>
      {header}
      <View className="p-4">
        <SettingsCard>
          <Text
            className="font-sofiaProSoftMed text-base"
            style={{ color: theme.inputText }}
          >
            This Lemmy content is marked 18+.
          </Text>
          <SettingsButton
            tone="gray"
            label="Show content"
            onPress={() => setConfirmed(true)}
          />
        </SettingsCard>
      </View>
    </>
  );
}
