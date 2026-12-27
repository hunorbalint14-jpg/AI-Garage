import { NextResponse } from "next/server";
import { tenantOrigin } from "@/lib/stripe";
import { getPortalContext, isQuoteExpired, requireOwnedQuote } from "@/lib/portal-auth";
import { depositCheckout, unpaidDeposit } from "@/lib/quote-deposit-pay";

// The "Pay deposit" button on an approved quote in the customer's account.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { location, customer } = await getPortalContext();
  const quotePage = new URL(`/dashboard/quotes/${id}`, req.url);
  if (!customer) return NextResponse.redirect(quotePage, 303);

  const quote = await requireOwnedQuote(customer.id, id);
  const deposit = isQuoteExpired(quote.expires_at) ? null : await unpaidDeposit(quote.id);
  if (!deposit) return NextResponse.redirect(quotePage, 303);

  const back = `${tenantOrigin(location.organization.slug)}/dashboard/quotes/${quote.id}`;
  try {
    const url = await depositCheckout(deposit, { success: `${back}?deposit=success`, cancel: back });
    return NextResponse.redirect(url === "paid" ? `${back}?deposit=success` : url, 303);
  } catch (err) {
    console.error("[portal/pay-deposit] checkout failed", err);
    quotePage.searchParams.set("deposit", "failed");
    return NextResponse.redirect(quotePage, 303);
  }
}
