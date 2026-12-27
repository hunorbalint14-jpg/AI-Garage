import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/stripe";
import { tenantQuoteUrl, verifyQuoteAccess } from "@/lib/quote-links";
import { depositCheckout, unpaidDeposit } from "@/lib/quote-deposit-pay";

// The "Pay deposit" button on an approved quote.
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const token = new URL(req.url).searchParams.get("t") ?? "";
  // The quote page explains a bad link, an expired quote or a deposit already paid.
  const quotePage = new URL(`/quote/${slug}?t=${encodeURIComponent(token)}`, req.url);

  const verify = await verifyQuoteAccess(slug, token, ["approved"]);
  const deposit = verify.ok ? await unpaidDeposit(verify.quote.id) : null;
  if (!deposit) return NextResponse.redirect(quotePage, 303);

  const success = `${publicOrigin()}/quote/${slug}/deposit-success?t=${token}`;
  try {
    const url = await depositCheckout(deposit, { success, cancel: tenantQuoteUrl(deposit.org.slug, slug, token) });
    return NextResponse.redirect(url === "paid" ? success : url, 303);
  } catch (err) {
    console.error("[quote/pay-deposit] checkout failed", err);
    quotePage.searchParams.set("deposit", "failed");
    return NextResponse.redirect(quotePage, 303);
  }
}
