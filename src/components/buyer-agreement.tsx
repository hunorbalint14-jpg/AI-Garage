import { buyerTerms, motWarning } from "@/lib/pre-purchase";

/** What someone has to agree to before booking an inspection of a car they want to buy. */
export function BuyerAgreement({
  motExpiry,
  appointment,
  visit = false,
  className,
  warningClassName,
}: {
  motExpiry: string | null;
  /** YYYY-MM-DD, or anything starting with it. */
  appointment: string;
  /** A mechanic goes to the seller. */
  visit?: boolean;
  className: string;
  warningClassName: string;
}) {
  const warning = motWarning(motExpiry, appointment.slice(0, 10), visit);
  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {warning && (
        <p role="status" className={warningClassName}>
          {warning}
        </p>
      )}
      {Object.entries(buyerTerms(visit)).map(([name, text]) => (
        <label key={name} className="flex items-start gap-2">
          <input type="checkbox" name={name} required className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{text}</span>
        </label>
      ))}
    </div>
  );
}
