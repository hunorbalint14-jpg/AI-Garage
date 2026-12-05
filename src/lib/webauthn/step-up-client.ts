import { startAuthentication } from "@simplewebauthn/browser";

// Browser-side passkey step-up: asks the authenticator to sign a fresh
// server challenge; on success the server sets the ai_mfa_verified cookie.
// Shared by /staff/mfa and the settings passkey list (which needs a step-up
// before adding or removing a passkey, AI Scan alert #43).
export async function passkeyStepUp(): Promise<void> {
  const begin = await fetch("/api/auth/passkey/stepup/begin", { method: "POST" });
  const options = (await begin.json().catch(() => ({}))) as Record<string, unknown>;
  if (!begin.ok) throw new Error((options.error as string) ?? "Something went wrong.");
  const assertion = await startAuthentication({
    optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]["optionsJSON"],
  });
  const complete = await fetch("/api/auth/passkey/stepup/complete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ assertion }),
  });
  const result = (await complete.json().catch(() => ({}))) as Record<string, unknown>;
  if (!complete.ok) throw new Error((result.error as string) ?? "Something went wrong.");
}
