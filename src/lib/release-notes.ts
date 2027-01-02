// Tenant-facing release notes, rendered at /staff/whats-new. Newest first.
//
// Maintained by hand (the copy is for garage staff, not developers); draft a
// new release from merged PRs with `npm run notes:draft`, then edit the titles
// into plain English before committing. Versions are CalVer: "YYYY.MM", with a
// ".2" suffix if a month gets more than one entry.

export type ReleaseEntryKind = "new" | "improved" | "fixed";

export type ReleaseEntry = {
  kind: ReleaseEntryKind;
  /** One line, plain English, tenant-facing. */
  title: string;
  /** Optional second sentence of detail. */
  body?: string;
};

export type ReleaseNote = {
  /** CalVer label, e.g. "2026.07". */
  version: string;
  /** ISO date the release note was published. */
  date: string;
  /** One-sentence summary shown under the version heading. */
  summary?: string;
  entries: ReleaseEntry[];
};

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: "2027.01",
    date: "2027-01-01",
    summary: "The AI helper now has a name.",
    entries: [
      {
        kind: "new",
        title: "Meet Val, your AI helper",
        body: "Ask Val in Support, the life-ring next to the bell. It answers from the manual and your garage's settings, and you can still raise a ticket to reach a person.",
      },
      {
        kind: "new",
        title: "Tell customers their car is ready",
        body: "When you mark a job complete, one tick sends the customer an email and a text saying the car is ready and where to collect it.",
      },
      {
        kind: "improved",
        title: "Shorter invoice lines for health check work",
        body: "Work approved from a health check now shows as a short line, such as \"Replace front brake discs and pads\", on the quote, job and invoice. The customer still sees the full explanation before they approve.",
      },
    ],
  },
  {
    version: "2026.12",
    date: "2026-12-30",
    summary:
      "Everything since the summer: customers book only free times, staff can start walk-in jobs, reminders go out once per customer, and the whole app is easier to read and use on a phone.",
    entries: [
      {
        kind: "new",
        title: "Start a job for a car that turns up without a booking",
        body: "Press New job, find the customer by registration, name or phone, and say what the car is in for. The diary fills itself in.",
      },
      {
        kind: "new",
        title: "Customers pick from times that are really free",
        body: "This works on your booking page, in the customer's account and on your own website. Staff are asked before they overfill a day.",
      },
      {
        kind: "new",
        title: "Inspections for people buying a car",
        body: "Buyers can book and pay online and get a report. You can also offer to go to the seller's address for a call-out fee. Set this up in Settings, under Booking.",
      },
      {
        kind: "new",
        title: "Order low stock in one tap",
        body: "Purchase orders lists parts that are running low, grouped by supplier, and fills in the order for you to check.",
      },
      {
        kind: "new",
        title: "Customers' replies come to you",
        body: "Set an email address for each branch in Settings, under Branches. Without one, your emails say that nobody reads replies.",
      },
      {
        kind: "new",
        title: "Damage map and photo history for courtesy cars",
        body: "Mark scratches and dents on a drawing of the car when it goes out and when it comes back.",
      },
      {
        kind: "improved",
        title: "One reminder per customer",
        body: "It covers every car and everything that is due, and leaves out work that is already booked.",
      },
      {
        kind: "improved",
        title: "You hear about every online booking and change",
        body: "The garage gets an email or a bell notification, and you can tell the customer when you move or cancel a booking.",
      },
      {
        kind: "improved",
        title: "The dashboard opens on today",
        body: "Today's schedule and what needs doing first are at the top. Mechanics see their own open jobs first.",
      },
      {
        kind: "improved",
        title: "Easier to read and use on a phone",
        body: "Text is bigger, lists fit the screen, and buttons and links are easier to tap.",
      },
      {
        kind: "improved",
        title: "Customers can stop marketing messages themselves",
        body: "Campaign and win-back emails have an unsubscribe link, and texts have an opt-out link.",
      },
      {
        kind: "fixed",
        title: "Losing signal no longer loses what you typed",
        body: "The page stays open and tells you when something may not have saved.",
      },
      {
        kind: "fixed",
        title: "VAT is added to quotes only when it applies",
        body: "A garage that isn't VAT registered no longer adds it. A registered garage can tick No VAT on a line, such as an MOT fee.",
      },
      {
        kind: "fixed",
        title: "Only owners, admins and managers can delete a customer or a vehicle",
      },
    ],
  },
  {
    version: "2026.07.3",
    date: "2026-07-11",
    summary:
      "A big one: trade accounts with monthly invoicing and statements, work you can prove was authorised, job profit on every screen, deferred work that chases itself, and moving in from your old system in minutes.",
    entries: [
      {
        kind: "new",
        title: "Trade accounts: one monthly invoice, statements and credit limits",
        body: "Mark a customer as an account customer with payment terms and an optional credit limit. Completed jobs roll into one month-end invoice, part-payments spread oldest-first, and statements with aging print or email in a click. Fleet contacts see their balance in the portal.",
      },
      {
        kind: "new",
        title: "Signed authorisation for every approval",
        body: "When a customer approves a quote, a tamper-proof authorisation record is kept — what they approved, when, from where. If work grows mid-job, a one-tap re-authorisation keeps you covered before the extra work starts.",
      },
      {
        kind: "new",
        title: "Profit on the job, the dashboard and the weekly digest",
        body: "Parts cost and labour rate turn every job into a mini P&L. Reports show gross profit and your effective labour rate; the weekly digest calls out what's dragging margin.",
      },
      {
        kind: "new",
        title: "Deferred work chases itself",
        body: "Declined and advised-but-unbooked work sits in one pipeline with its value, and an automated 14/30-day follow-up brings it back with a booking link. What comes back is tracked as recovered revenue.",
      },
      {
        kind: "new",
        title: "Move in from TechMan, Garage Hive or Autowork Online",
        body: "Import customers, vehicles, service history, reminder dates and past invoices from CSV — preview first, nothing partial ever saved. Known exports map themselves, and AI can propose the mapping for anything else.",
      },
      {
        kind: "new",
        title: "A garage website, written for you",
        body: "Publish a fast one-page site at your booking address: services with prices, live opening hours, branches, reviews and a Book now button. AI drafts the wording from your setup answers; you stay in control of every word.",
      },
      {
        kind: "new",
        title: "Getting-started checklist and sample data",
        body: "New teams see a setup checklist that ticks itself as real things get done, with an Ask-AI shortcut on every step. Explore safely with clearly-badged sample data and wipe it in one click.",
      },
      {
        kind: "new",
        title: "How was it? — a pulse after every job",
        body: "A one-tap satisfaction question goes out after each visit. Happy customers get pointed at your Google reviews; unhappy ones come straight to you before they go public.",
      },
      {
        kind: "improved",
        title: "Growth plans can add sites beyond seven, self-serve",
        body: "Adding an eighth location shows the £25/month price up front and bills it automatically — no need to contact us.",
      },
      {
        kind: "fixed",
        title: "Account statements now credit invoices paid by card",
        body: "Invoices settled through Stripe or marked paid showed as outstanding on statements — they now show a settlement line on the day they were paid.",
      },
    ],
  },
  {
    version: "2026.07.2",
    date: "2026-07-10",
    summary:
      "Digital vehicle health checks: grade a car on your phone, let AI write the customer wording, and get work approved item by item.",
    entries: [
      {
        kind: "new",
        title: "Vehicle health checks on your phone (beta)",
        body: "Open a job and tap Health check. Grade the exceptions red or amber with photos, then confirm the rest are OK in one tap — a 33-point check in under five minutes.",
      },
      {
        kind: "new",
        title: "AI turns tech shorthand into customer-friendly wording",
        body: "“osf lower arm bush split” becomes a clear explanation of what was found and why it matters. Every line stays editable before it goes out, and the flow works without AI too.",
      },
      {
        kind: "new",
        title: "Customers approve work item by item from the report",
        body: "Send the branded report by email, SMS or WhatsApp — photos, urgency and a price per finding. Approved items land straight on the job; deposits, reminders and expiry work exactly like quotes.",
      },
      {
        kind: "new",
        title: "Previously advised work follows the vehicle",
        body: "Declined or unquoted advisories appear on the customer's record and on the vehicle's next job, so nothing gets forgotten.",
      },
    ],
  },
  {
    version: "2026.07",
    date: "2026-07-06",
    summary: "Help that comes to you: in-app support with an assistant that knows your garage, plus a completely rebuilt user manual.",
    entries: [
      {
        kind: "new",
        title: "Support widget on every staff page",
        body: "The life-ring next to the bell answers questions instantly and raises tickets to the AI Garage team without leaving the page — replies land right back in the widget.",
      },
      {
        kind: "new",
        title: "The assistant knows your garage",
        body: "Ask about your own opening hours, services or whether Stripe is connected — it answers from your real settings and respects each person's role.",
      },
      {
        kind: "new",
        title: "Rebuilt user manual",
        body: "Every page documented, with search, walkthrough videos, step-by-step guides and troubleshooting boxes. Open it from the support widget's citations or at /staff/manual.",
      },
      {
        kind: "improved",
        title: "Support widget works properly on phones and tablets",
        body: "Bottom-sheet layout, no more zooming when you type, and the toast notifications fit the screen.",
      },
      {
        kind: "improved",
        title: "Role-aware dashboard",
        body: "Owners see the money, mechanics see their day — the dashboard now leads with what your role needs.",
      },
      {
        kind: "fixed",
        title: "Finance pages now match what accountants can see in the navigation",
      },
    ],
  },
];

/** Newest release (the array is maintained newest-first). */
export function latestRelease(): ReleaseNote {
  return RELEASE_NOTES[0];
}

/** True while the newest release is fresh enough to badge in the nav. */
export function hasFreshRelease(now: Date = new Date(), days = 14): boolean {
  const latest = RELEASE_NOTES[0];
  if (!latest) return false;
  const age = now.getTime() - new Date(latest.date).getTime();
  return age >= 0 && age < days * 86_400_000;
}

// ── Draft generation (used by scripts/generate-release-notes.ts; pure and
//    unit-tested here) ────────────────────────────────────────────────────────

/** Map a conventional-commit subject to a draft entry, or null to skip. */
export function draftEntryFromSubject(subject: string): ReleaseEntry | null {
  // "feat(scope): title (#123)" — capture type and title, drop the PR ref.
  const m = /^(\w+)(?:\([^)]*\))?(!)?:\s*(.+?)(?:\s*\(#\d+\))?$/.exec(subject.trim());
  if (!m) return null;
  const [, type, , title] = m;
  const kind: ReleaseEntryKind | null =
    type === "feat" ? "new" : type === "fix" ? "fixed" : type === "perf" ? "improved" : null;
  if (!kind) return null; // chore/docs/refactor/test/build → not tenant-facing
  // Dependabot / lockfile noise.
  if (/^bump |^update .*dependenc/i.test(title)) return null;
  return { kind, title };
}

/** Draft entries from a list of commit subjects (newest first is fine). */
export function draftFromSubjects(subjects: string[]): ReleaseEntry[] {
  return subjects
    .map(draftEntryFromSubject)
    .filter((e): e is ReleaseEntry => e !== null);
}

/** Next CalVer for a given date, deduping against existing versions. */
export function nextVersion(date: Date, existing: string[]): string {
  const base = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}`;
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}.${n}`)) n++;
  return `${base}.${n}`;
}
