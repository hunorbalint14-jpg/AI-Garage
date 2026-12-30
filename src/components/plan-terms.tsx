import { addressOneLine, garageLabel } from "@/lib/garage-identity";
import { planTerms } from "@/lib/plan-terms";

/** The terms of a service plan, shown in full beside its pay buttons. */
export function PlanTerms({
  plan,
  garage,
}: {
  plan: Parameters<typeof planTerms>[0];
  garage: { orgName: string; locationName: string | null; address: string | null; phone: string | null; email: string | null };
}) {
  const contact = [garageLabel(garage), addressOneLine(garage.address), garage.phone, garage.email].filter(Boolean).join(", ");
  return (
    <div className="text-sm text-gray-300">
      <p className="font-medium text-white">Before you subscribe</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {planTerms(plan).map((term) => (
          <li key={term}>{term}</li>
        ))}
      </ul>
      <p className="mt-2 text-gray-400">
        Your plan is with {contact}. Contact them with any question or complaint. Your usual legal rights about services
        not carried out with reasonable care are not affected.
      </p>
    </div>
  );
}
