"use server";

import { AiLimitError } from "@/lib/ai-allowance";
import { requireStaffContext } from "@/lib/staff-context";
import { runDiagnostic, type DiagnosisResult } from "@/lib/ai-diagnostic";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";

export type StaffDiagnosticResult = { error: string } | DiagnosisResult;

export async function runStaffDiagnostic(
  symptom: string,
  vehicleDescription?: string,
): Promise<StaffDiagnosticResult> {
  const ctx = await requireStaffContext();
  if (!symptom.trim()) return { error: "Symptom is required." };

  const limited = await enforceRateLimit("ai", ctx.user.id);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  try {
    return await runDiagnostic(symptom, vehicleDescription, {
      locationId: ctx.location.id,
      organizationId: ctx.organization.id,
      userId: ctx.user.id,
      feature: "diagnostic",
    });
  } catch (err) {
    if (err instanceof AiLimitError) return { error: err.message };
    const msg = err instanceof Error ? err.message : String(err);
    return { error: `Diagnosis failed: ${msg}` };
  }
}
