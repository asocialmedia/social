import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Clapperboard,
  Sticker,
  ImageIcon,
  MessageSquare,
  SendHorizonal,
  X,
} from "lucide-react-native";
import { useEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  UserAvatar,
  useViewerAvatarUrl,
} from "@/components/avatar/user-avatar";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  PURPLE_GRADIENT,
  themeText,
  iconButton,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import type { InlineRichInputRef } from "@/features/composer/components/inline-rich-input";
import {
  keyboardOverlap,
  keyboardScreenTop,
} from "@/lib/layout/keyboard-overlap";
import { useAppTheme } from "@/theme";

import { useEddieComposerStore } from "../state/eddie-composer-store";
// Floating eddie bar for the post screen, port of web's mobile
// FloatingPostEditor (components/layouts/navigation/mobile/
// floating-post-editor.tsx): a bottom bar (background/95, hairline top
// border, soft upward shadow) holding
// - the reply chip "Replying to @user" + one-line preview + X, when a row's
//   Reply targeted an eddie
// - a 36px avatar, the premium-input field ("Reply to @u..." / "Add your
//   Eddie to the flow...") and, collapsed, the round orange "Send" pill
// - expanded while focused: the attachment tile, round Image / GIF buttons
//   (purple while the picker is open), the length counter, "Send", the GIF
//   picker
// It sits flush with the post viewport and rises above the keyboard.
import { ComposerAnchor } from "./composer-anchor";
import { EddieAttachmentTile } from "./eddie-attachment-tile";
import { EddieLinkPreviews } from "./eddie-link-previews";
import { EddieMediaTray } from "./eddie-media-tray";
import { EddieRichField } from "./eddie-rich-field";
import {
  MAX_EDDIE_CHARS,
  MAX_EDDIE_WORDS,
  useEddieSender,
} from "./use-eddie-sender";

const PURPLE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(70, 40, 170, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)";

function RoundIconButton({
  active,
  disabled,
  icon: Icon,
  label,
  onPress,
}: {
  active?: boolean;
  disabled?: boolean;
  icon: typeof ImageIcon;
  label: string;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const resting = iconButton(isDark);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={disabled && styles.dimmed}
    >
      {({ pressed }) =>
        active ? (
          <Gradient3D
            colors={PURPLE_GRADIENT}
            shadows={PURPLE_SHADOWS}
            style={styles.round}
          >
            <Icon color="#ffffff" size={16} />
          </Gradient3D>
        ) : (
          <View
            style={[
              styles.round,
              {
                backgroundColor: resting.background,
                boxShadow: resting.shadows,
              },
              pressed && { backgroundColor: "rgba(246, 107, 21, 0.1)" },
            ]}
          >
            <Icon color={pressed ? "#f66b15" : text.muted} size={16} />
          </View>
        )
      }
    </Pressable>
  );
}

function SendPill({
  disabled,
  height,
  onPress,
  sending,
}: {
  disabled: boolean;
  height: number;
  onPress: () => void;
  sending: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel="Send eddie"
      accessibilityRole="button"
      disabled={disabled || sending}
      onPress={onPress}
      style={(disabled || sending) && styles.dimmed}
    >
      {({ pressed }) => (
        <Gradient3D
          colors={ORANGE_GRADIENT}
          shadows={ORANGE_BUTTON_SHADOWS}
          style={[styles.sendPill, { height }, pressed && styles.pressed]}
        >
          {sending ? (
            <ActivityIndicator color="#ffffff" size={16} />
          ) : (
            <SendHorizonal color="#ffffff" size={16} />
          )}
          <Text style={styles.sendText}>Send</Text>
        </Gradient3D>
      )}
    </Pressable>
  );
}

export function FloatingEddieBar({
  onHeightChange,
  postId,
  viewportBottom,
}: {
  onHeightChange?: (height: number) => void;
  postId: string;
  viewportBottom: number;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useSessionContext();
  const viewerAvatar = useViewerAvatarUrl();
  const replyingTo = useEddieComposerStore((state) =>
    state.replyingTo?.postId === postId ? state.replyingTo : null
  );
  const setReplyingTo = useEddieComposerStore((state) => state.setReplyingTo);
  const sender = useEddieSender(postId, replyingTo?.commentId ?? null);
  const params = useLocalSearchParams<{ eddie?: string }>();
  const fieldRef = useRef<InlineRichInputRef>(null);
  useEffect(() => {
    if (params.eddie !== "1") {
      return;
    }
    const timer = setTimeout(() => fieldRef.current?.focus(), 350);
    return () => clearTimeout(timer);
  }, [params.eddie]);
  const [focused, setFocused] = useState(false);
  const [picker, setPicker] = useState<"gif" | "sticker" | null>(null);
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const restingBottomInset = useRef(insets.bottom);
  useEffect(() => {
    if (keyboardTop === null) {
      restingBottomInset.current = insets.bottom;
    }
  }, [insets.bottom, keyboardTop]);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (event) => {
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardTop(
        keyboardScreenTop({
          bottomInset: restingBottomInset.current,
          height: event.endCoordinates.height,
          platform: Platform.OS,
          screenHeight: Dimensions.get("screen").height,
          screenY: event.endCoordinates.screenY,
        })
      );
    });
    const hide = Keyboard.addListener(hideEvent, (event) => {
      Keyboard.scheduleLayoutAnimation(event);
      setKeyboardTop(null);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (!user) {
    // Guests get the login pill, like web's FloatingPostEditor fallback and
    // the gust floating bar. The detail screen's GuestAuthBar still owns the
    // full-width banner; this pill keeps the composer slot actionable.
    return (
      <ComposerAnchor
        keyboardTop={keyboardTop}
        onHeightChange={onHeightChange}
        viewportBottom={viewportBottom}
      >
        <View
          style={[
            styles.bar,
            {
              backgroundColor: isDark
                ? "rgba(31, 31, 31, 0.95)"
                : "rgba(249, 249, 249, 0.95)",
              borderTopColor: isDark
                ? "rgba(255, 255, 255, 0.1)"
                : "rgba(0, 0, 0, 0.08)",
              paddingBottom: 8 + insets.bottom,
            },
          ]}
        >
          <View style={styles.inner}>
            <Pressable
              accessibilityLabel="Log in to add an Eddie"
              accessibilityRole="button"
              onPress={() => router.push("/(auth)/login")}
              style={styles.guestPill}
            >
              <MessageSquare color="#ffffff" size={16} />
              <Text style={styles.guestText}>Log in to add an Eddie</Text>
            </Pressable>
          </View>
        </View>
      </ComposerAnchor>
    );
  }

  const expanded =
    focused ||
    picker !== null ||
    sender.attachments.length > 0 ||
    sender.text.trim().length > 0;
  const busy = sender.isBusy || sender.sending || !sender.canAttach;
  const handleChangeText = (value: string) => sender.setText(value);
  const submit = async () => {
    const created = await sender.send();
    if (created && useEddieComposerStore.getState().replyingTo === replyingTo) {
      setPicker(null);
      setReplyingTo(null);
      fieldRef.current?.blur();
      Keyboard.dismiss();
    }
  };
  return (
    <ComposerAnchor
      keyboardTop={keyboardTop}
      onHeightChange={onHeightChange}
      viewportBottom={viewportBottom}
    >
      <View
        style={[
          styles.bar,
          {
            backgroundColor: isDark
              ? "rgba(31, 31, 31, 0.95)"
              : "rgba(249, 249, 249, 0.95)",
            borderTopColor: isDark
              ? "rgba(255, 255, 255, 0.1)"
              : "rgba(0, 0, 0, 0.08)",
            paddingBottom: 8 + (keyboardTop === null ? insets.bottom : 0),
          },
        ]}
      >
        <ScrollView
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={{
            flexGrow: 0,
            maxHeight: Math.max(
              140,
              viewportBottom -
                keyboardOverlap(viewportBottom, keyboardTop) -
                insets.top -
                16
            ),
          }}
          contentContainerStyle={styles.inner}
        >
          {replyingTo ? (
            <View
              style={[
                styles.replyChip,
                {
                  backgroundColor: isDark
                    ? "rgba(255, 255, 255, 0.05)"
                    : "rgba(0, 0, 0, 0.05)",
                },
              ]}
            >
              <View style={styles.replyCopy}>
                <Text style={[styles.replyLabel, { color: text.muted }]}>
                  Replying to{" "}
                  <Text style={styles.replyHandle}>@{replyingTo.username}</Text>
                </Text>
                {replyingTo.preview ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.replyPreview, { color: text.muted }]}
                  >
                    {replyingTo.preview}
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityLabel="Cancel reply"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setReplyingTo(null)}
                style={styles.replyClose}
              >
                <X color={text.muted} size={14} />
              </Pressable>
            </View>
          ) : null}
          <View style={styles.row}>
            <UserAvatar radius={10} size={36} url={viewerAvatar} />
            <EddieRichField
              key={`${postId}:${replyingTo?.commentId ?? "root"}`}
              inputRef={fieldRef}
              autoFocus={params.eddie === "1" || Boolean(replyingTo)}
              editable={!sender.sending}
              onChange={handleChangeText}
              onFocusChange={setFocused}
              onSubmit={submit}
              placeholder={
                replyingTo
                  ? `Reply to @${replyingTo.username}...`
                  : "Add your Eddie to the flow..."
              }
              value={sender.text}
            />
            {expanded ? null : (
              <SendPill
                disabled={!sender.canSubmit}
                height={36}
                onPress={() => {
                  void submit();
                }}
                sending={sender.sending}
              />
            )}
          </View>
          {expanded ? (
            <View>
              {sender.attachments.length > 0 ? (
                <View style={styles.attachments}>
                  {sender.attachments.map((attachment) => (
                    <EddieAttachmentTile
                      attachment={attachment}
                      key={attachment.localId}
                      onRemove={() =>
                        sender.removeAttachment(attachment.localId)
                      }
                      onRetry={() => sender.retryAttachment(attachment.localId)}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.expandedRow}>
                <View style={styles.expandedLeft}>
                  {sender.attachments.length === 0 ? (
                    <View style={styles.iconCluster}>
                      <RoundIconButton
                        disabled={busy}
                        icon={ImageIcon}
                        label="Add image or GIF"
                        onPress={() => {
                          setPicker(null);
                          void sender.pickImage();
                        }}
                      />
                      <RoundIconButton
                        active={picker === "sticker"}
                        disabled={busy}
                        icon={Sticker}
                        label="Add a Zeph sticker"
                        onPress={() => {
                          Keyboard.dismiss();
                          setPicker(picker === "sticker" ? null : "sticker");
                        }}
                      />
                      <RoundIconButton
                        active={picker === "gif"}
                        disabled={busy}
                        icon={Clapperboard}
                        label="Search and add a GIF"
                        onPress={() => {
                          Keyboard.dismiss();
                          setPicker(picker === "gif" ? null : "gif");
                        }}
                      />
                    </View>
                  ) : null}
                  {sender.nearLimit ? (
                    <Text
                      style={[
                        styles.counter,
                        {
                          color: sender.exceeded
                            ? text.destructive
                            : text.muted,
                        },
                      ]}
                    >
                      {sender.words}/{MAX_EDDIE_WORDS}w · {sender.text.length}/
                      {MAX_EDDIE_CHARS}c
                    </Text>
                  ) : null}
                </View>
                <SendPill
                  disabled={!sender.canSubmit}
                  height={32}
                  onPress={() => {
                    void submit();
                  }}
                  sending={sender.sending}
                />
              </View>

              {picker &&
                sender.canAttach &&
                sender.attachments.length === 0 && (
                  <EddieMediaTray
                    picker={picker}
                    disabled={busy}
                    onClose={() => setPicker(null)}
                    sender={sender}
                  />
                )}
              <EddieLinkPreviews
                key={`${postId}:${replyingTo?.commentId ?? "root"}`}
                content={sender.text}
              />
            </View>
          ) : null}
        </ScrollView>
      </View>
    </ComposerAnchor>
  );
}

const styles = StyleSheet.create({
  attachments: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  bar: {
    borderTopWidth: 1,
    boxShadow: "0 -4px 20px rgba(0, 0, 0, 0.15)",
    padding: 8,
  },
  counter: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  dimmed: {
    opacity: 0.5,
  },
  expandedLeft: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  expandedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    marginTop: 8,
    paddingTop: 8,
  },
  field: {
    borderRadius: 12,
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
    maxHeight: 112,
    minHeight: 40,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },

  guestPill: {
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    borderRadius: 9999,
    flexDirection: "row",
    gap: 8,
    height: 48,
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  guestText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
  },
  iconCluster: {
    flexDirection: "row",
    gap: 4,
  },
  inner: {
    alignSelf: "center",
    maxWidth: 512,
    width: "100%",
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  replyChip: {
    alignItems: "flex-start",
    borderRadius: 8,
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  replyClose: {
    alignItems: "center",
    height: 20,
    justifyContent: "center",
    marginTop: 2,
    width: 20,
  },
  replyCopy: {
    flex: 1,
    minWidth: 0,
  },
  replyHandle: {
    color: "#f66b15",
    fontFamily: "SofiaProBold",
  },
  replyLabel: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
  },
  replyPreview: {
    fontFamily: "SofiaProReg",
    fontSize: 11,
    opacity: 0.8,
  },
  round: {
    alignItems: "center",
    borderRadius: 9999,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  sendPill: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 16,
  },
  sendText: {
    color: "#ffffff",
    fontFamily: "SofiaProMed",
    fontSize: 14,
  },
});
