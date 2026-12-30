import type { Metadata } from "next";

import ResetPasswordForm from "@/components/auth/forms/reset-password-form";
import { socialPreview } from "@/lib/seo/social-preview";

export const metadata: Metadata = {
  ...socialPreview("reset-password"),
  title: "Reset Password",
};

export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
