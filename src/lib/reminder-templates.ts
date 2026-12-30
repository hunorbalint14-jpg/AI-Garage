// Reusable reminder message templates. The cron route drafts ONE template per
// (location, reminder type, channel kind) per run and substitutes per-customer
// values locally — instead of one Claude call per customer, which dominated
// the route's runtime and AI spend.
//
// Kept free of SDK imports so it stays unit-testable without an Anthropic key.

export type ReminderTemplateVars = {
  firstName: string;
  vehicle: string;
  registration: string;
  dueDate: string;
};

// A usable template must contain at least these — a draft that dropped one
// would send the same text to every customer with details missing.
export const REQUIRED_PLACEHOLDERS = ["{{first_name}}", "{{registration}}", "{{due_date}}"] as const;

export function isUsableReminderTemplate(template: string): boolean {
  return REQUIRED_PLACEHOLDERS.every((p) => template.includes(p));
}

export function renderReminderTemplate(template: string, vars: ReminderTemplateVars): string {
  return template
    .replaceAll("{{first_name}}", vars.firstName)
    .replaceAll("{{vehicle}}", vars.vehicle)
    .replaceAll("{{registration}}", vars.registration)
    .replaceAll("{{due_date}}", vars.dueDate);
}

// Static fallbacks when the AI draft fails or omits a required placeholder.
// Wording matches the per-customer fallbackReminderMessage /
// fallbackSmsReminderMessage in ai-messages.ts.

export function fallbackReminderEmailTemplate(
  reminderType: "mot" | "service",
  garageName: string,
): string {
  const label = reminderType === "mot" ? "MOT" : "service";
  return `Hi {{first_name}},\n\nThis is a friendly reminder that your {{vehicle}} ({{registration}}) is due for its ${label} on {{due_date}}.\n\nClick the button below to book your appointment with ${garageName}.\n\nThank you for your custom.`;
}

export function fallbackSmsReminderTemplate(
  reminderType: "mot" | "service",
  garageName: string,
): string {
  const label = reminderType === "mot" ? "MOT" : "service";
  return `Hi {{first_name}}, your {{registration}} ${label} is due {{due_date}}. Tap the link to book with ${garageName}.`;
}

export type DueItem = {
  label: "MOT" | "service" | "road tax";
  registration: string;
  vehicle: string;
  /** YYYY-MM-DD */
  dueDate: string;
  /** The car is already coming in for something else. */
  booking: { at: string; here: boolean } | null;
};

function joinWords(words: string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const ukDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString("en-GB", { timeZone: "Europe/London", ...options });
const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A reminder's name at the start of an email subject or a list line. */
export const reminderName = (type: string) => (type === "mot" ? "MOT" : type === "tax" ? "Road tax" : capitalised(type));

/**
 * One message for everything a customer has coming up. Used when there is more
 * than one thing, or when the car is already booked in for something else.
 * `toBook` is false when nothing needs a new booking.
 */
export function combinedReminder(args: {
  firstName: string;
  garageName: string;
  garagePhone: string | null;
  items: DueItem[];
}): { subject: string; email: string; short: string; toBook: boolean } {
  const { firstName, garageName, garagePhone, items } = args;
  const byCar = Map.groupBy(items, (i) => i.registration);
  const toBook = items.some((i) => i.label !== "road tax" && !i.booking);

  const alsoDoIt = (style: "long" | "short") =>
    [...byCar.values()].flatMap((due) => {
      const work = due.filter((i) => i.booking);
      if (work.length === 0) return [];
      const { registration, booking } = work[0];
      const when = booking!.here
        ? "is with us now"
        : `is booked in with us on ${ukDate(booking!.at, style === "long" ? { weekday: "long", day: "numeric", month: "long" } : { weekday: "short", day: "numeric", month: "short" })}`;
      const add = garagePhone ? `Call us on ${garagePhone} and we'll add it.` : "Let us know and we'll add it.";
      return [`${registration} ${when}. Shall we do the ${joinWords(work.map((i) => i.label))} while it's here? ${add}`];
    });

  const email = [
    `Hi ${firstName},`,
    "Due soon:",
    items
      .map((i) => {
        const tax = i.label === "road tax" ? ". Renew at gov.uk/renew-vehicle-tax" : "";
        const car = i.vehicle === i.registration ? i.registration : `${i.registration} (${i.vehicle})`;
        return `- ${capitalised(i.label)} for ${car}: ${ukDate(i.dueDate, { day: "numeric", month: "long", year: "numeric" })}${tax}`;
      })
      .join("\n"),
    ...alsoDoIt("long"),
    ...(toBook ? ["Click the button below to book."] : []),
    `Thank you,\n${garageName}`,
  ].join("\n\n");

  const dueList = [...byCar]
    .map(([reg, due]) => `${reg} ${due.map((i) => `${i.label} ${ukDate(i.dueDate, { day: "numeric", month: "short" })}`).join(", ")}`)
    .join("; ");
  const short = [
    `Hi ${firstName}, due soon: ${dueList}.`,
    ...alsoDoIt("short"),
    ...(items.some((i) => i.label === "road tax") ? ["Renew tax at gov.uk/renew-vehicle-tax."] : []),
    toBook ? `Tap the link to book with ${garageName}.` : garageName,
  ].join(" ");

  const labels = [...new Set(items.map((i) => i.label))];
  return { subject: `${capitalised(joinWords(labels))} due soon — ${joinWords([...byCar.keys()])}`, email, short, toBook };
}
