import { mastodonPostId } from "@asm/protocols/discovery";
import { Redirect, useLocalSearchParams } from "expo-router";

export default function MastodonLink() {
  const { uri: raw, media } = useLocalSearchParams();
  const uri = mastodonPostId.safeParse(raw).data;
  if (uri && typeof media === "string" && /^[0-3]$/u.test(media)) {
    return (
      <Redirect
        href={{ pathname: "/external-media", params: { uri, index: media } }}
      />
    );
  }
  return (
    <Redirect
      href={uri ? { params: { uri }, pathname: "/external-post" } : "/"}
    />
  );
}
