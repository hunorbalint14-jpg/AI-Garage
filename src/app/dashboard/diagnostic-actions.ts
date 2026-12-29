"use server";

import { AiLimitError } from "@/lib/ai-allowance";
import { createClient } from "@/lib/supabase/server";
import { runDiagnostic, type DiagnosisResult } from "@/lib/ai-diagnostic";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { getCurrentTenant } from "@/lib/tenant-data";

export type CustomerDiagnosticResult = { error: string } | DiagnosisResult;

export async function runCustomerDiagnostic(
  symptom: string,
  vehicleDescription?: string,
): Promise<CustomerDiagnosticResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." };
  if (!symptom.trim()) return { error: "Tell us what the car is doing first." };

  // Cap Anthropic calls per user to prevent cost-DoS from a cheap account.
  const limited = await enforceRateLimit("ai", user.id);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  // Attribute AI usage to the tenant whose portal this is (org derived from
  // location in the overview view). Tenant is resolved from the subdomain.
  const tenant = await getCurrentTenant();
  if (!tenant) return { error: "Open your garage's own page to use this." };

  try {
    return await runDiagnostic(
      symptom,
      vehicleDescription,
      { locationId: tenant.location.id, organizationId: tenant.organization.id, userId: user.id, feature: "diagnostic_customer" },
    );
  } catch (err) {
    if (err instanceof AiLimitError) {
      return { error: "This isn't available right now. Please contact the garage and they'll be able to help." };
    }
    console.error("[diagnostic] customer diagnosis failed", err);
    return { error: "We couldn't get an answer just now. Please try again, or contact the garage." };
  }
}
