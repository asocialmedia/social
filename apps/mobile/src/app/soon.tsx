import { useRouter } from "expo-router";

import errorImage from "@/assets/images/error.png";
import { StatusActionButton } from "@/components/feedback/status-action-button";
import { StatusScreen } from "@/components/feedback/status-screen";

export default function ComingSoon() {
  const router = useRouter();
  return (
    <StatusScreen
      action={
        <StatusActionButton
          label="Back Home"
          onPress={() => {
            router.replace("/");
          }}
        />
      }
      description="This feature is still under development. Check back later."
      image={errorImage}
      title="Coming Soon"
    />
  );
}
