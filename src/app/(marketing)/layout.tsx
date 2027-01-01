import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { getCurrentTenant } from "@/lib/tenant-data";

// These sell AI Garage to garages, so a garage's own address doesn't have them.
export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  if (await getCurrentTenant()) notFound();
  return <MarketingShell>{children}</MarketingShell>;
}
