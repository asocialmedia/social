import { Button } from "@asm/ui/shadui/button";
import errorImage from "@assets/general/error.png";
import Link from "next/link";

import { StatusScreen } from "@/components/layouts/feedback/status-screen";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata = {
  ...socialPreview("soon"),
  description: "This feature is under development.",
  robots: { follow: false, index: false },
  title: "Coming Soon",
};

export default function ComingSoonPage() {
  return (
    <StatusScreen
      action={
        <Button asChild variant="premium">
          <Link href="/">Back Home</Link>
        </Button>
      }
      description="This feature is still under development. Check back later."
      image={errorImage}
      minHeight="min-h-dvh"
      title="Coming Soon"
    />
  );
}
