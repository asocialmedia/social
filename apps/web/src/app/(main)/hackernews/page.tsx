import { redirect } from "next/navigation";

export default function LegacyHackerNews() {
  redirect("/world?source=hackernews");
}
