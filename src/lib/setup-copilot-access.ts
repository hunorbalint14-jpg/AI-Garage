import "server-only";
import type { StaffContext } from "@/lib/staff-context";
import { isFeatureEnabled } from "@/lib/feature-flags";

// Who may use the setup copilot: the org's real owner (not a platform operator
// acting as owner, who stays out of owner-only first-run flows), with the
// setup_copilot flag on. Returns the refusal message, or null when allowed.
export async function setupCopilotRefusal(ctx: StaffContext): Promise<string | null> {
  if (ctx.orgRole !== "owner" || ctx.platformAccess) return "Only the account owner can run setup.";
  if (!(await isFeatureEnabled("setup_copilot"))) return "The setup copilot isn't switched on.";
  return null;
}
