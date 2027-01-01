import { planTerms, planTrader } from "@/lib/plan-terms";

/** The terms of a service plan, shown in full beside its pay buttons. */
export function PlanTerms({
  plan,
  garage,
}: {
  plan: Parameters<typeof planTerms>[0];
  garage: Parameters<typeof planTrader>[0];
}) {
  return (
    <div className="text-sm text-gray-300">
      <p className="font-medium text-white">Before you subscribe</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {planTerms(plan).map((term) => (
          <li key={term}>{term}</li>
        ))}
      </ul>
      <p className="mt-2 text-gray-400">{planTrader(garage)}</p>
    </div>
  );
}
