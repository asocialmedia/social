import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { X } from "lucide-react-native";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { MotionModal } from "@/components/surface/motion-modal";
import { resolveProfileImageUrl } from "@/features/home/components/profile-utils";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

import {
  messageImageSource,
  MESSAGE_IMAGE_CACHE_POLICY,
} from "../lib/message-image-source";
import { useMessagesIdentity } from "../state/message-identity";

export function DetailsBanner({
  avatar,
  banner,
}: {
  avatar?: string | null;
  banner?: string | null;
}) {
  const { theme } = useAppTheme();
  const { mediaCookie, userId } = useMessagesIdentity();
  const [failed, setFailed] = useState<string | null>(null);
  const api = getApiBaseUrl();
  const bannerUrl = resolveProfileImageUrl(banner, api);
  const avatarUrl = resolveProfileImageUrl(avatar, api);
  const cover =
    bannerUrl && bannerUrl !== failed
      ? messageImageSource(bannerUrl, api, userId, mediaCookie).source
      : null;
  return (
    <View pointerEvents="none" style={{ height: 96, overflow: "hidden" }}>
      <LinearGradient
        colors={["#ff9500", "#e65500", "#8b2f00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {!cover && avatarUrl && (
        <Image
          source={{ uri: avatarUrl }}
          blurRadius={28}
          contentFit="cover"
          style={[StyleSheet.absoluteFill, { transform: [{ scale: 1.75 }] }]}
        />
      )}
      {cover && (
        <Image
          source={cover}
          cachePolicy={MESSAGE_IMAGE_CACHE_POLICY}
          onError={() => setFailed(bannerUrl)}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      )}
      <LinearGradient
        colors={[cover ? "transparent" : "rgba(0,0,0,0.34)", theme.containerBg]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export function ChatDetailsDrawer({
  header,
  tabs,
  children,
  overlay,
  onClose,
  onOverlayBack,
  busy,
  section,
}: {
  header: ReactNode;
  tabs: ReactNode;
  children: ReactNode;
  overlay: ReactNode;
  onClose: () => void;
  onOverlayBack?: () => void;
  busy: boolean;
  section: string;
}) {
  const { theme } = useAppTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const progress = useSharedValue(0);
  const origin = useSharedValue(0);
  const [expanded, setExpanded] = useState(false);
  const travel = Math.max(1, height * 0.4 - insets.top);
  const pan = createDrawerPan()
    .activeOffsetY([-6, 6])
    .onStart(() => {
      "worklet";
      origin.set(progress.get());
    })
    .onUpdate((event) => {
      "worklet";
      progress.set(
        Math.max(-0.4, Math.min(1, origin.get() - event.translationY / travel))
      );
    })
    .onFinalize((event, completed) => {
      "worklet";
      const start = origin.get();
      if (!completed) {
        progress.set(withTiming(expanded ? 1 : 0));
        return;
      }
      const projected = progress.get() - (event.velocityY * 0.12) / travel;
      if (!busy && start < 0.5 && projected < -0.28) {
        scheduleOnRN(onClose);
        return;
      }
      const full = projected > 0.5;
      progress.set(withTiming(full ? 1 : 0, { duration: 220 }));
      scheduleOnRN(setExpanded, full);
    });
  const size = useAnimatedStyle(() => ({
    height: height * 0.6 + progress.get() * travel,
    borderTopLeftRadius: 16 * (1 - progress.get()),
    borderTopRightRadius: 16 * (1 - progress.get()),
  }));
  return (
    <MotionModal
      transparent
      visible
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onOverlayBack ?? (busy ? undefined : onClose)}
    >
      <GestureHandlerRootView
        style={{
          flex: 1,
          justifyContent: "flex-end",
          backgroundColor: "rgba(0,0,0,0.52)",
        }}
      >
        <Pressable
          accessibilityLabel="Dismiss chat details"
          disabled={busy}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View
          style={[
            size,
            { backgroundColor: theme.containerBg, overflow: "hidden" },
          ]}
        >
          <GestureDetector gesture={pan}>
            <View collapsable={false}>
              {header}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  expanded ? "Collapse chat details" : "Expand chat details"
                }
                onPress={() => {
                  progress.set(withTiming(expanded ? 0 : 1, { duration: 220 }));
                  setExpanded(!expanded);
                }}
                style={{
                  position: "absolute",
                  top: 0,
                  alignSelf: "center",
                  height: 40,
                  width: 96,
                  alignItems: "center",
                  paddingTop: 12,
                }}
              >
                <View
                  style={{
                    width: 40,
                    height: 5,
                    borderRadius: 8,
                    backgroundColor: "rgba(255,255,255,0.72)",
                  }}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close chat details"
                disabled={busy}
                onPress={onClose}
                style={{
                  position: "absolute",
                  top: 12,
                  right: 12,
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: theme.containerBg,
                  borderColor: theme.cardBorder,
                  borderWidth: 1,
                  opacity: 0.9,
                }}
              >
                <X size={16} color={theme.inputText} />
              </Pressable>
            </View>
          </GestureDetector>
          <View style={{ paddingHorizontal: 10, paddingBottom: 8 }}>
            {tabs}
          </View>
          <ScrollView
            key={section}
            style={{ flex: 1, marginBottom: insets.bottom }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              gap: 12,
              paddingTop: 8,
              paddingHorizontal: 10,
              paddingBottom: 16,
            }}
          >
            {children}
          </ScrollView>
        </Animated.View>
        {overlay}
      </GestureHandlerRootView>
    </MotionModal>
  );
}

function createDrawerPan() {
  return Gesture.Pan();
}
