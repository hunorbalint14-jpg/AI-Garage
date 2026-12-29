import Link from "next/link";
import { SignupForm } from "./signup-form";
import { AuthPage } from "@/components/auth-page";

export const metadata = { title: "Create your garage" };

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
