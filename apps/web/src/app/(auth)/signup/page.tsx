import type { Metadata } from "next";

import ClientSignupPage from "@/app/(auth)/client/client-sign-up-page";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata: Metadata = {
  ...socialPreview("signup"),
  alternates: { canonical: "/signup" },
  title: "Sign Up",
};

export default function SignupPage() {
  return <ClientSignupPage />;
}
