import type { Metadata } from "next";
import Link from "next/link";
import { SignupForm } from "./signup-form";
import { AuthPage } from "@/components/auth-page";
import { PLATFORM_URL } from "@/lib/platform-seo";

export const metadata: Metadata = {
  title: "Create your garage",
  description: "Start free with AI Garage. Set up bookings, job cards, reminders and invoices for your UK garage in a few minutes. No card needed.",
  alternates: { canonical: `${PLATFORM_URL}/signup` },
};

export default function SignupPage() {
  return (
    <AuthPage
      topRight={
        <Link href="/staff/login" className="shrink-0 py-2 text-sm text-gray-300 transition-colors hover:text-white">
          Sign in
        </Link>
      }
    >
      <SignupForm />
    </AuthPage>
  );
}
