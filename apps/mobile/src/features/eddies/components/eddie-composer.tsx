// Inline eddie composer, 1:1 port of web's CommentInput
// (components/comments/composer/comment-input.tsx):
// - guests: sidebar-subcard row "Log in to join the conversation" with a
//   btn-3d-gray "Log in" pill
// - signed in: 40px avatar, optional "Replying to @u · Cancel" line, then a
//   premium-input rounded-2xl box holding the text field (Enter sends) and
//   the button row: counter near the limit, pill "Image" and "GIFs" (purple
//   3D while the picker is open), orange "Send" + arrow; with an attachment
//   the tile sits in the box and Send drops below it
// - the attachment tray shares the editor surface
import { useRouter } from "expo-router";
import {
  Clapperboard,
  Sticker,
  ImagePlus,
  SendHorizonal,
} from "lucide-react-native";
import { useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  UserAvatar,
  useViewerAvatarUrl,
} from "@/components/avatar/user-avatar";
import { reelsInput } from "@/components/media/gif-picker";
import { Gradient3D } from "@/components/surface/gradient-3d";
import {
  btnGray,
  ORANGE_BUTTON_SHADOWS,
  ORANGE_GRADIENT,
  premiumInput,
  pressedPill,
  PURPLE_GRADIENT,
  themeText,
} from "@/components/surface/recipes";
import { useSessionContext } from "@/features/auth/state/session";
import { InlineSuggestions } from "@/features/composer/components/inline-suggestions";
import {
  activeTrigger,
  applySuggestion,
} from "@/features/composer/lib/inline-relations";
import type { FeedComment } from "@/features/feed/lib/feed-api";
import { useAppTheme } from "@/theme";

import { EddieAttachmentTile } from "./eddie-attachment-tile";
import { EddieLinkPreviews } from "./eddie-link-previews";
import { EddieMediaTray } from "./eddie-media-tray";
import { useEddieKeyboard } from "./eddie-scroll";
import {
  MAX_EDDIE_CHARS,
  MAX_EDDIE_WORDS,
  useEddieSender,
} from "./use-eddie-sender";

const PURPLE_SHADOWS =
  "inset 0 0 0 1px rgba(255, 255, 255, 0.25), inset 0 1.5px 2px rgba(255, 255, 255, 0.5), 0 0 0 1px rgba(70, 40, 170, 0.95), 0 1px 1px rgba(255, 255, 255, 0.4), 0 3px 5px rgba(0, 0, 0, 0.12)";

export function PillIconButton({
  active,
  disabled,
  icon: Icon,
  label,
  onPress,
}: {
  active?: boolean;
  disabled?: boolean;
  icon: typeof ImagePlus;
  label: string;
  onPress: () => void;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const pressedTone = pressedPill(isDark);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={disabled && styles.dimmed}
    >
      {({ pressed }) => {
        if (active) {
          return (
            <Gradient3D
              colors={PURPLE_GRADIENT}
              shadows={PURPLE_SHADOWS}
              style={[styles.pill, pressed && styles.pressed]}
            >
              <Icon color="#ffffff" size={16} />
            </Gradient3D>
          );
        }
        return (
          <View style={[styles.pill, pressed && styles.pressed]}>
            {pressed ? (
              <Gradient3D
                colors={pressedTone.gradient}
                shadows={pressedTone.shadows}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            <Icon color={pressed ? pressedTone.color : text.muted} size={16} />
          </View>
        );
      }}
    </Pressable>
  );
}

export function SendButton({
  disabled,
  label,
  onPress,
  sending,
}: {
  disabled: boolean;
  label: string;
  onPress: () => void;
  sending: boolean;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: sending, disabled }}
      disabled={disabled || sending}
      onPress={onPress}
      style={(disabled || sending) && styles.dimmed}
    >
      {({ pressed }) => (
        <Gradient3D
          colors={ORANGE_GRADIENT}
          radius={12}
          shadows={ORANGE_BUTTON_SHADOWS}
          style={[styles.send, pressed && styles.pressed]}
        >
          {sending ? (
            <ActivityIndicator color="#ffffff" size={16} />
          ) : (
            <>
              <Text style={styles.sendText}>Send</Text>
              <SendHorizonal color="#ffffff" size={16} />
            </>
          )}
        </Gradient3D>
      )}
    </Pressable>
  );
}

export function EddieComposer({
  autoFocus,
  inline = false,
  onCancel,
  onPosted,
  parentId,
  placeholder = "Add your Eddie to the flow...",
  postId,
  reels = false,
  replyingTo,
}: {
  autoFocus?: boolean;
  // The inline reply slot. Drops the standalone composer's vertical margin: the
  // wrapper already spaces it, and that margin pushed the 40px avatar off the
  // rail's AVATAR_CENTER, breaking the reply indent.
  inline?: boolean;
  onCancel?: () => void;
  onPosted?: (comment: FeedComment) => void;
  parentId?: string;
  placeholder?: string;
  postId: string;
  // The gust drawer's composer: web's `reels-input` field (hairline border,
  // soft lip, orange 3px focus halo) instead of premium-input.
  reels?: boolean;
  replyingTo?: { username: string } | null;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const router = useRouter();
  const { user } = useSessionContext();
  const viewerAvatar = useViewerAvatarUrl();
  const sender = useEddieSender(postId, parentId);
  const [focused, setFocused] = useState(false);
  const box = useEddieKeyboard(focused);
  const [picker, setPicker] = useState<"gif" | "sticker" | null>(null);
  // Caret tracking for the @/# suggestion trigger, mirroring the fleet
  // composer's focused + selection gate. The pick writes the caret back
  // through `selection` once, then releases it on the next native update.
  const [cursor, setCursor] = useState(0);
  const [forcedSelection, setForcedSelection] = useState<{
    end: number;
    start: number;
  } | null>(null);
  const input = premiumInput(isDark, focused);
  const reelsField = reelsInput(isDark);
  const boxSurface = reels
    ? {
        backgroundColor: reelsField.background,
        borderColor: reelsField.border,
        borderWidth: 1,
        boxShadow: focused
          ? `${reelsField.shadows}, 0 0 0 3px rgba(255, 149, 0, 0.18)`
          : reelsField.shadows,
      }
    : { backgroundColor: input.background, boxShadow: input.shadows };

  if (!user) {
    const gray = btnGray(isDark).resting;
    return (
      <View
        style={[
          styles.guest,
          {
            backgroundColor: isDark ? "#1f1f1f" : "#f9f9f9",
            borderColor: isDark
              ? "rgba(255, 255, 255, 0.08)"
              : "rgba(0, 0, 0, 0.08)",
          },
        ]}
      >
        <Text style={[styles.guestText, { color: text.muted }]}>
          Log in to join the conversation
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/(auth)/login")}
        >
          <Gradient3D
            colors={gray.colors}
            shadows={gray.shadows}
            style={styles.guestButton}
          >
            <Text style={[styles.guestButtonText, { color: gray.text }]}>
              Log in
            </Text>
          </Gradient3D>
        </Pressable>
      </View>
    );
  }

  const submit = async () => {
    const created = await sender.send();
    if (created) {
      setPicker(null);
      onPosted?.(created);
    }
  };

  const busy = sender.isBusy || sender.sending || !sender.canAttach;
  const trigger =
    focused && !sender.sending ? activeTrigger(sender.text, cursor) : null;
  const pickToken = (token: string) => {
    if (!trigger) {
      return;
    }
    const next = applySuggestion(sender.text, cursor, trigger, token);
    sender.setText(next.text);
    setCursor(next.cursor);
    setForcedSelection({ end: next.cursor, start: next.cursor });
  };
  const counter = sender.nearLimit ? (
    <Text
      style={[
        styles.counter,
        { color: sender.exceeded ? text.destructive : text.muted },
      ]}
    >
      {sender.words}/{MAX_EDDIE_WORDS}w · {sender.text.length}/{MAX_EDDIE_CHARS}
      c
    </Text>
  ) : null;
  const sendButton = (
    <SendButton
      disabled={!sender.canSubmit}
      label={parentId ? "Send reply" : "Send eddie"}
      onPress={() => {
        void submit();
      }}
      sending={sender.sending}
    />
  );

  return (
    <View style={[styles.wrap, inline && styles.wrapInline]}>
      <View style={styles.row}>
        <UserAvatar size={40} url={viewerAvatar} />
        <View style={styles.column}>
          {replyingTo ? (
            <View style={styles.replyLine}>
              <Text style={[styles.replyText, { color: text.muted }]}>
                Replying to{" "}
                <Text style={styles.replyHandle}>@{replyingTo.username}</Text>
              </Text>
              {onCancel ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={6}
                  onPress={onCancel}
                >
                  {({ pressed }) => {
                    const gray =
                      btnGray(isDark)[pressed ? "pressed" : "resting"];
                    return (
                      <Gradient3D
                        colors={gray.colors}
                        radius={9999}
                        shadows={gray.shadows}
                        style={[styles.cancelPill, pressed && styles.pressed]}
                      >
                        <Text style={[styles.cancelText, { color: gray.text }]}>
                          Cancel
                        </Text>
                      </Gradient3D>
                    );
                  }}
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <View
            ref={box}
            collapsable={false}
            style={[
              styles.box,
              boxSurface,
              sender.attachments.length > 0 && styles.boxWithAttachment,
            ]}
          >
            <TextInput
              accessibilityLabel={placeholder}
              autoFocus={autoFocus}
              editable={!sender.sending}
              multiline
              onBlur={() => setFocused(false)}
              onChangeText={(value) => {
                sender.setText(value);
                setForcedSelection(null);
              }}
              onFocus={() => setFocused(true)}
              onSelectionChange={(event) => {
                setCursor(event.nativeEvent.selection.start);
                setForcedSelection(null);
              }}
              onSubmitEditing={() => {
                void submit();
              }}
              placeholder={placeholder}
              placeholderTextColor={input.placeholder}
              returnKeyType="send"
              selection={forcedSelection ?? undefined}
              style={[styles.field, { color: input.text }]}
              submitBehavior="submit"
              value={sender.text}
            />
            {sender.attachments.length === 0 ? (
              <View style={styles.buttonRow}>
                {counter}
                <View style={styles.buttonCluster}>
                  <PillIconButton
                    disabled={busy}
                    icon={ImagePlus}
                    label="Add image or GIF"
                    onPress={() => {
                      setPicker(null);
                      void sender.pickImage();
                    }}
                  />
                  <PillIconButton
                    active={picker === "sticker"}
                    disabled={busy}
                    icon={Sticker}
                    label="Add a Zeph sticker"
                    onPress={() => {
                      Keyboard.dismiss();
                      setPicker(picker === "sticker" ? null : "sticker");
                    }}
                  />
                  <PillIconButton
                    active={picker === "gif"}
                    disabled={busy}
                    icon={Clapperboard}
                    label="Search and add a GIF"
                    onPress={() => {
                      Keyboard.dismiss();
                      setPicker(picker === "gif" ? null : "gif");
                    }}
                  />
                  {sendButton}
                </View>
              </View>
            ) : (
              <>
                {sender.attachments.map((attachment) => (
                  <EddieAttachmentTile
                    attachment={attachment}
                    key={attachment.localId}
                    onRemove={() => sender.removeAttachment(attachment.localId)}
                    onRetry={() => sender.retryAttachment(attachment.localId)}
                  />
                ))}
                <View style={styles.attachmentFooter}>
                  <View>{counter}</View>
                  {sendButton}
                </View>
              </>
            )}
            {picker && sender.canAttach && sender.attachments.length === 0 && (
              <EddieMediaTray
                picker={picker}
                disabled={busy}
                onClose={() => setPicker(null)}
                sender={sender}
              />
            )}
          </View>
          {/* @/# mention + tag suggestions and live link previews, ported from
              web's CommentInput (comment-suggestions + LinkEmbedComposer).
              The floating bar already has both; the inline composer matches
              it so replies from the thread get the same affordances. */}
          <InlineSuggestions
            active={trigger}
            excludedTags={[]}
            excludedUserIds={[]}
            onPickTag={(tag) => pickToken(tag)}
            onPickUser={(pick) => pickToken(pick.username)}
          />
          <EddieLinkPreviews content={sender.text} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  attachmentFooter: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 4,
  },
  box: {
    borderRadius: 16,
    paddingBottom: 6,
    paddingLeft: 12,
    paddingRight: 8,
    paddingTop: 6,
  },
  boxWithAttachment: {
    gap: 8,
  },
  buttonCluster: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    marginLeft: "auto",
  },
  buttonRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  cancelPill: {
    alignItems: "center",
    height: 26,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  cancelText: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
  },
  column: {
    flex: 1,
    minWidth: 0,
  },
  counter: {
    fontFamily: "SofiaProMed",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  dimmed: {
    opacity: 0.5,
  },
  field: {
    fontFamily: "SofiaProReg",
    fontSize: 14,
    lineHeight: 22,
    maxHeight: 160,
    minHeight: 24,
    paddingVertical: 8,
  },

  guest: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    marginVertical: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  guestButton: {
    height: 32,
    paddingHorizontal: 16,
  },
  guestButtonText: {
    fontFamily: "SofiaProMed",
    fontSize: 12,
    letterSpacing: -0.3,
  },
  guestText: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 14,
  },
  pill: {
    alignItems: "center",
    borderRadius: 9999,
    height: 32,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  pressed: {
    transform: [{ translateY: 1 }],
  },
  replyHandle: {
    color: "#f66b15",
    fontFamily: "SofiaProMed",
  },
  replyLine: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    marginBottom: 4,
  },
  replyText: {
    fontFamily: "SofiaProReg",
    fontSize: 12,
  },
  row: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 10,
  },
  send: {
    flexDirection: "row",
    gap: 6,
    height: 32,
    paddingHorizontal: 16,
  },
  sendText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 14,
  },
  wrap: {
    marginVertical: 12,
    width: "100%",
  },
  wrapInline: {
    marginVertical: 0,
  },
});
