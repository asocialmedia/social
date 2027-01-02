import { Reply, Send, Smile, X } from "lucide-react-native";
import { memo, useState, useEffect } from "react";
import type { RefObject } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { ComposerToolButton } from "@/features/messages/components/composer-tool-button";
import { MessageExpressionKeyboard } from "@/features/messages/components/message-expression-keyboard";
import { surface3d, sendButton } from "@/features/messages/lib/message-recipes";
import { useMessageTextDraft } from "@/features/messages/state/message-text-draft";
import { useAppTheme } from "@/theme";

// Only the composer subscribes to the room draft, so typing skips the timeline.
export const CommunityChatComposer = memo(
  ({
    accent,
    channelName,
    wide = false,
    draftKey,
    thread,
    inputRef,
    onClearReply,
    onDiscardFailedSend,
    onSubmit,
    onSticker,
    onRetry,
    replyingToName,
    replyText,
    sendError,
    sending,
  }: {
    accent: string;
    channelName: string;
    wide?: boolean;
    draftKey: string;
    thread: boolean;
    inputRef: RefObject<TextInputInstance | null>;
    onClearReply: () => void;
    onDiscardFailedSend: () => void;
    onSubmit: (content: string) => void;
    onSticker: (id: string) => Promise<void>;
    onRetry: () => void;
    replyingToName: string | null;
    replyText?: string;
    sendError: string | null;
    sending: boolean;
  }) => {
    const { theme, isDark } = useAppTheme();
    const surface = surface3d(isDark);
    const insets = useSafeAreaInsets();
    const content = useMessageTextDraft(
      (state) => state.drafts[draftKey] ?? ""
    );
    const [focused, setFocused] = useState(false);
    const button = sendButton(isDark);
    const [expressions, setExpressions] = useState<
      "emoji" | "gifs" | "stickers" | null
    >(null);
    useEffect(() => {
      if (!expressions) {
        return;
      }
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        setExpressions(null);
        return true;
      });
      return () => back.remove();
    }, [expressions]);
    const [keyboardVisible, setKeyboardVisible] = useState(false);
    useEffect(() => {
      const show = Keyboard.addListener(
        Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
        () => setKeyboardVisible(true)
      );
      const hide = Keyboard.addListener(
        Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
        () => setKeyboardVisible(false)
      );
      return () => {
        show.remove();
        hide.remove();
      };
    }, []);
    const trimmed = content.trim();
    const blocked = sending || Boolean(sendError);

    const updateDraft = (value: string) => {
      const drafts = useMessageTextDraft.getState();
      if (value) {
        drafts.save(draftKey, value);
      } else {
        drafts.clear(draftKey);
      }
    };
    return (
      <View
        style={[
          styles.composer,
          {
            marginHorizontal: wide ? 20 : 12,
            backgroundColor: surface.background,
            borderColor: surface.border,
            boxShadow: focused
              ? `${surface.shadows}, 0 0 0 2px rgba(246,107,21,0.3)`
              : surface.shadows,
            marginBottom: keyboardVisible ? 8 : Math.max(insets.bottom + 6, 12),
          },
        ]}
      >
        {replyingToName ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 8,
              paddingVertical: 8,
              marginBottom: 8,
              borderWidth: 1,
              borderRadius: 14,
              backgroundColor: surface.background,
              borderColor: surface.border,
              boxShadow: surface.shadows,
            }}
          >
            <Reply color={accent} size={14} />
            <View className="min-w-0 flex-1">
              <Text
                numberOfLines={1}
                style={{
                  color: theme.inputText,
                  fontSize: 12,
                  fontFamily: "SofiaProBold",
                }}
              >
                Replying to {replyingToName}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: theme.dividerText,
                  fontSize: 12,
                  fontFamily: "SofiaProReg",
                }}
              >
                {replyText || "Message"}
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Cancel reply"
              onPress={onClearReply}
              className="size-8 items-center justify-center"
            >
              <X color={theme.dividerText} size={14} />
            </Pressable>
          </View>
        ) : null}
        {expressions ? (
          <View
            style={{
              paddingBottom: 12,
              borderBottomWidth: 1,
              borderBottomColor: theme.dividerLine,
            }}
          >
            <MessageExpressionKeyboard
              canCreate
              disabled={blocked}
              stickersEnabled
              tab={expressions}
              onTabChange={setExpressions}
              onEmoji={(emoji) => {
                if (content.length + emoji.length <= 4000) {
                  updateDraft(content + emoji);
                }
              }}
              onCommunitySticker={onSticker}
            />
          </View>
        ) : null}
        <View className="flex-row items-end gap-2">
          <ComposerToolButton
            raised
            label="Open stickers and GIFs"
            icon={Smile}
            active={Boolean(expressions)}
            disabled={blocked}
            onPress={() => {
              Keyboard.dismiss();
              setExpressions(expressions ? null : "stickers");
            }}
          />
          <TextInput
            onFocus={() => {
              setFocused(true);
              setExpressions(null);
            }}
            onBlur={() => setFocused(false)}
            ref={inputRef}
            accessibilityLabel={`Message ${channelName}`}
            maxLength={4000}
            multiline
            underlineColorAndroid="transparent"
            selectionColor={accent}
            onChangeText={updateDraft}
            onSubmitEditing={() => {
              if (trimmed && !blocked) {
                onSubmit(trimmed);
              }
            }}
            placeholder={thread ? "Reply to thread…" : `Message ${channelName}`}
            placeholderTextColor={theme.dividerText}
            submitBehavior="submit"
            returnKeyType="send"
            style={[styles.composerInput, { color: theme.inputText }]}
            value={content}
          />
          <Pressable
            accessibilityLabel="Send message"
            accessibilityRole="button"
            disabled={!trimmed || blocked}
            onPress={() => onSubmit(trimmed)}
          >
            {({ pressed }) => (
              <Gradient3D
                radius={22}
                colors={
                  pressed ? button.pressedGradient : button.restingGradient
                }
                shadows={button.shadows}
                style={[
                  styles.sendButton,
                  { opacity: trimmed && !blocked ? 1 : 0.5 },
                ]}
              >
                {sending ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Send color="#fff" size={20} />
                )}
              </Gradient3D>
            )}
          </Pressable>
        </View>
        {sendError ? (
          <View style={styles.retryRow}>
            <Text style={[styles.retryText, { color: theme.errorBannerText }]}>
              {sendError}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={sending}
              onPress={onRetry}
            >
              <Text style={[styles.retryAction, { color: accent }]}>Retry</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onDiscardFailedSend}>
              <Text style={[styles.retryAction, { color: theme.dividerText }]}>
                Discard
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  }
);
CommunityChatComposer.displayName = "CommunityChatComposer";

const styles = StyleSheet.create({
  composer: {
    borderRadius: 24,
    borderWidth: 1,
    gap: 8,
    padding: 8,
  },
  composerInput: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 16,
    maxHeight: 144,
    minHeight: 44,
    lineHeight: 24,
    includeFontPadding: false,
    paddingHorizontal: 0,
    paddingVertical: 10,
    textAlignVertical: "center",
  },
  sendButton: {
    alignItems: "center",
    height: 44,
    width: 44,
    justifyContent: "center",
  },
  retryAction: { fontFamily: "SofiaProBold", fontSize: 12 },
  retryRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: "rgba(220,38,38,0.06)",
  },
  retryText: { flex: 1, fontFamily: "SofiaProReg", fontSize: 12 },
});
