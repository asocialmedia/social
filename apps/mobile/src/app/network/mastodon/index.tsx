import { mastodonPostId } from "@asm/protocols/discovery";
import { Redirect, useLocalSearchParams } from "expo-router";

export default function MastodonLink() {
  const uri = mastodonPostId.safeParse(useLocalSearchParams().uri).data;
  return (
    <Redirect
      href={uri ? { params: { uri }, pathname: "/external-post" } : "/"}
    />
  );
}
