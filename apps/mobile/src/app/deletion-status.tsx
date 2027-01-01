import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";

import background from "@/assets/images/signup-image.jpg";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { useInstall } from "@/features/auth/state/install";
import {
  SettingsButton,
  SettingsInput,
} from "@/features/settings/components/settings-ui";
import { describeDeletion } from "@/features/settings/lib/deletion-receipt";
import { objectOf } from "@/features/settings/lib/settings-api";
import type { SettingsMutationResult } from "@/features/settings/lib/settings-api";
import { getApiBaseUrl } from "@/lib/network/api-env";
import { useAppTheme } from "@/theme";

const unavailable =
  "Couldn’t check deletion. Keep your code and try again later.";
async function lookup(
  receipt: string,
  controller: AbortController
): Promise<SettingsMutationResult> {
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(
      `${getApiBaseUrl()}/api/users/account-deletion/status`,
      {
        method: "POST",
        body: JSON.stringify({ receipt }),
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      }
    );
    const data: unknown = await response.json();
    if (response.ok) {
      return { kind: "success", data };
    }
    if (
      response.status === 403 &&
      objectOf(data)?.error === "install-token-required"
    ) {
      return { kind: "install-token-required" };
    }
    return { kind: "error", status: response.status, message: unavailable };
  } finally {
    clearTimeout(timer);
  }
}

export default function DeletionStatus() {
  const { theme } = useAppTheme();
  const router = useRouter();
  const { runWithInstallToken } = useInstall();
  const [receipt, setReceipt] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  const activeControllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
    };
  }, []);
  async function check() {
    if (busy) {
      return;
    }
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    setMessage("");
    setBusy(true);
    try {
      const result = await runWithInstallToken(
        () => lookup(receipt, controller),
        (value) => value.kind === "install-token-required"
      );
      if (!mountedRef.current || activeControllerRef.current !== controller) {
        return;
      }
      if (result?.kind === "success") {
        setMessage(describeDeletion(result.data) ?? unavailable);
      } else if (result?.kind === "error" && result.status === 404) {
        setMessage(
          "No matching request. Check your code. Receipts expire 30 days after completion."
        );
      } else {
        setMessage(unavailable);
      }
    } catch {
      if (!mountedRef.current || activeControllerRef.current !== controller) {
        return;
      }
      setMessage(unavailable);
    }
    if (activeControllerRef.current === controller) {
      activeControllerRef.current = null;
      setBusy(false);
    }
  }
  return (
    <AuthShell backgroundImage={background} heading="Deletion status">
      <View style={{ gap: 16 }}>
        <Text style={{ color: theme.dividerText, fontFamily: "SofiaProReg" }}>
          Enter your private receipt code to check progress without signing in.
          Never share this code with support.
        </Text>
        <SettingsInput
          label="Receipt code"
          placeholder="Paste your 64-character code"
          secureTextEntry
          editable={!busy}
          value={receipt}
          onChangeText={(value) => {
            setMessage("");
            setReceipt(value.trim());
          }}
        />
        <SettingsButton
          label="Check status"
          block
          loading={busy}
          disabled={busy || !/^[a-f0-9]{64}$/u.test(receipt)}
          onPress={check}
        />
        {message ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: theme.inputLabel, fontFamily: "SofiaProMed" }}
          >
            {message}
          </Text>
        ) : null}
        <SettingsButton
          label="Go back"
          block
          tone="gray"
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace("/")
          }
        />
      </View>
    </AuthShell>
  );
}
