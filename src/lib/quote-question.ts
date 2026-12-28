import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyGarage } from "@/lib/notify-garage";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";

export type AskResult = { error: string } | { success: true };

type Person = { full_name: string | null; phone: string | null; email: string | null };
type Car = { registration: string | null };

/** Pass a customer's question about a quote on to the garage. Check first that they may open the quote. */
export async function sendQuoteQuestion(quoteId: string, question: string): Promise<AskResult> {
  const asked = question.trim().slice(0, 1000);
  if (!asked) return { error: "Please type your question first." };
  const limit = await enforceRateLimit("quoteQuestion", quoteId, { scope: "global" });
  if (!limit.ok) return tooManyAttemptsError(limit.retryAfter);

  // A quote for extra work has its customer and car on the job.
  const who = "customer:customers(full_name, phone, email), vehicle:vehicles(registration)";
  const { data } = await createAdminClient()
    .from("quotes")
    .select(`job_id, location_id, created_by, location:locations(organization_id), ${who}, job:jobs(${who})`)
    .eq("id", quoteId)
    .maybeSingle();
  if (!data) return { error: "Your question could not be sent. Please call the garage." };
  const quote = data as unknown as {
    job_id: string | null;
    location_id: string;
    created_by: string | null;
    location: { organization_id: string | null } | null;
    customer: Person | null;
    vehicle: Car | null;
    job: { customer: Person | null; vehicle: Car | null } | null;
  };

  const customer = quote.customer ?? quote.job?.customer;
  const name = customer?.full_name ?? "A customer";
  const reg = (quote.vehicle ?? quote.job?.vehicle)?.registration ?? "their vehicle";
  const contact = [customer?.phone, customer?.email].filter(Boolean).join(" or ");
  after(
    notifyGarage({
      to: "branch",
      userId: quote.created_by,
      locationId: quote.location_id,
      organizationId: quote.location?.organization_id ?? null,
      kind: "quote.question",
      subject: `${name} has a question about their quote (${reg})`,
      text: `${name} asked about the quote on ${reg}:\n\n"${asked}"\n\n${contact ? `Reply to them on ${contact}.` : "There is no phone number or email for them on file."}`,
      body: [`"${asked}"`, contact].filter(Boolean).join(" · "),
      href: quote.job_id ? `/staff/jobs/${quote.job_id}` : `/staff/quotes/${quoteId}`,
      entityType: quote.job_id ? "job_quote" : "standalone_quote",
      entityId: quoteId,
    }),
  );
  return { success: true };
}
