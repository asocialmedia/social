import type { ExternalPost } from "@asm/protocols/contracts";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";

import { useAppTheme } from "@/theme";

import { externalRequest } from "../lib/external-interactions";

export function MastodonWarning({ post }: { post: ExternalPost }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) {
      return;
    }
    const controller = new AbortController();
    async function reveal() {
      try {
        const params = new URLSearchParams({
          uri: post.id,
          revision: post.revision,
          kind: "reveal",
        });
        const body = await externalRequest(params, {
          signal: controller.signal,
          cache: "no-store",
        });
        const value = z
          .object({ text: z.string().min(1).max(3000) })
          .parse(body);
        if (!controller.signal.aborted) {
          setText(value.text);
        }
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      }
    }
    void reveal();
    const timer = setTimeout(() => {
      setOpen(false);
      setText(null);
      setFailed(false);
    }, 60_000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, post.id, post.revision]);
  function toggle() {
    setText(null);
    setFailed(false);
    setOpen(!open);
  }
  const label = open ? "Hide content" : "Show content";
  const message = failed
    ? "This content is unavailable."
    : (text ?? "Loading…");

  const { theme } = useAppTheme();
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={(event) => {
          event.stopPropagation();
          toggle();
        }}
        style={{ paddingVertical: 10, alignSelf: "flex-start" }}
      >
        <Text
          style={{
            color: theme.inputText,
            fontFamily: "SofiaProBold",
            textDecorationLine: "underline",
          }}
        >
          {label}
        </Text>
      </Pressable>
      {open ? (
        <Text
          className="font-sofiaProSoft"
          accessibilityLiveRegion="polite"
          style={{ color: theme.inputText }}
        >
          {message}
        </Text>
      ) : null}
    </View>
  );
}
