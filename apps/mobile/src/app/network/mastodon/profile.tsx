import { mastodonAuthorId } from "@asm/protocols/discovery";
import { Redirect, useLocalSearchParams } from "expo-router";

export default function MastodonLink() {
  const actor = mastodonAuthorId.safeParse(useLocalSearchParams().actor).data;
  return (
    <Redirect
      href={actor ? { params: { actor }, pathname: "/external-profile" } : "/"}
    />
  );
}
