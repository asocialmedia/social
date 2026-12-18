import { useSyncExternalStore } from "react";
import { View } from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import { SettingsButton } from "@/features/settings/components/settings-ui";

import { currentDialog, resolveDialog, subscribeDialogs } from "./dialog-queue";

const tones = {
  default: "primary",
  cancel: "gray",
  destructive: "danger",
} as const;
export function DialogHost() {
  const dialog = useSyncExternalStore(subscribeDialogs, currentDialog);
  if (!dialog) {
    return null;
  }
  return (
    <DialogPanel
      title={dialog.title}
      description={dialog.description}
      busy={!dialog.dismissible}
      onClose={() => resolveDialog(dialog)}
    >
      <View className="flex-row flex-wrap justify-end gap-2">
        {dialog.choices.map((choice) => (
          <SettingsButton
            key={choice.text}
            label={choice.text}
            size="sm"
            tone={tones[choice.style ?? "default"]}
            onPress={() => resolveDialog(dialog, choice)}
          />
        ))}
      </View>
    </DialogPanel>
  );
}
