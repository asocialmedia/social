import { Image } from "expo-image";
import { Text, View, StyleSheet } from "react-native";

import noMediaImage from "@/assets/images/nomedia.png";
import notFoundImage from "@/assets/images/notfound.png";
import { useAppTheme } from "@/theme";

export function ProfileEmptyState({
  title,
  description,
  media,
}: {
  title: string;
  description: string;
  media: boolean;
}) {
  const { theme } = useAppTheme();
  const image = media ? noMediaImage : notFoundImage;
  return (
    <View style={styles.empty}>
      <Image contentFit="contain" source={image} style={styles.emptyImage} />
      <View style={styles.emptyTextWrap}>
        <Text style={[styles.emptyTitle, { color: theme.inputText }]}>
          {title}
        </Text>
        <Text style={[styles.emptyCopy, { color: theme.dividerText }]}>
          {description}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    alignItems: "center",
    gap: 12,
    justifyContent: "center",
    minHeight: 260,
    paddingHorizontal: 32,
    paddingVertical: 24,
  },
  emptyCopy: {
    fontFamily: "SofiaProReg",
    fontSize: 13,
    textAlign: "center",
  },
  emptyImage: {
    height: 120,
    width: 120,
  },
  emptyTextWrap: {
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontFamily: "SofiaProBold",
    fontSize: 16,
    textAlign: "center",
  },
});
