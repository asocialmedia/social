import type { Metadata } from "next";

import ClientLoginPage from "@/app/(auth)/client/client-login-page";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata: Metadata = {
  ...socialPreview("login"),
  alternates: { canonical: "/login" },
  title: "Login",
};

export default function LoginPage() {
  return <ClientLoginPage />;
}
