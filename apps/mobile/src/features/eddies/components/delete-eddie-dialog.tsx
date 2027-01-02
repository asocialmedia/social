import { Trash2 } from "lucide-react-native";
import { View } from "react-native";

import { DialogPanel } from "@/components/surface/dialog-panel";
import { SettingsButton } from "@/features/settings/components/settings-ui";
import { useAppTheme } from "@/theme";

export function DeleteEddieDialog({
  deleting,
  onCancel,
  onConfirm,
  open,
}: {
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  open: boolean;
}) {
  const { isDark } = useAppTheme();
  if (!open) {
    return null;
  }
  return (
    <DialogPanel
      title="Delete Eddie?"
      titleIcon={<Trash2 size={19} color={isDark ? "#ff9d92" : "#b91c1c"} />}
      description="This will permanently delete your Eddie. You can’t undo this action."
      busy={deleting}
      onClose={onCancel}
    >
      <View className="flex-row gap-3">
        <View className="min-w-0 flex-1">
          <SettingsButton
            block
            label="Cancel"
            tone="gray"
            radius={12}
            disabled={deleting}
            onPress={onCancel}
          />
        </View>
        <View className="min-w-0 flex-1">
          <SettingsButton
            block
            label="Delete"
            tone="danger"
            radius={12}
            loading={deleting}
            onPress={onConfirm}
          />
        </View>
      </View>
    </DialogPanel>
  );
}
