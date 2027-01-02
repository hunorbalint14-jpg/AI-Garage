// Source of truth for the end-to-end user manual (both portals).
//
// One entry per section drives BOTH:
//   - the Playwright capture (e2e/screenshots/capture.spec.ts) — `route`,
//     `persona`, `host`, and the optional `capture` hints say where to go and
//     what to shoot. Sections with `noShot: true` are concept pages (no UI to
//     capture) and are skipped by the capturer. `stepper` entries request
//     extra state shots (`<portal>/<id>--<n>.png`) via the ACTIONS registry in
//     the capture spec; `video` marks a section whose flow is recorded by
//     e2e/screenshots/video.spec.ts into docs/internal/help-videos/.
//   - the HTML assembler (scripts/build-help-doc.ts) — `title`, `purpose`,
//     `steps`/`prose`, `notes`, `roles`, `troubleshooting`, `diagram`,
//     `stepper`, `video` become the body beside (or instead of) the shot.
//
// Adding a section is cheap: append one entry here, re-run `npm run help:gen`.

export type Persona = "public" | "customer" | "staff";

export type Troubleshoot = {
  /** The symptom, as the user would describe it. */
  problem: string;
  /** What to check / do. */
  fix: string;
};

export type StepperStep = {
  /** Caption under the shot for this step. Screenshot file is
   *  `<portal>/<id>--<index+1>.png`, produced by the capture ACTIONS registry. */
  caption: string;
};

export type Section = {
  /** Stable slug — also the screenshot filename (`<portal>/<id>.png`) + the
   *  in-page anchor. Keep it kebab-case and unique within its part. */
  id: string;
  title: string;
  /** Which signed-in identity Playwright should use to reach the page. */
  persona: Persona;
  /** Path under the host. Dynamic detail pages use `capture.clickToDetail`
   *  from a listing route instead of a hard-coded id. */
  route: string;
  /** Tenant subdomain (default) or the root/apex host. */
  host?: "tenant" | "root";
  /** One-line "what this is for", shown under the section title. */
  purpose: string;
  /** Who can see this page — rendered as a badge. Omit for "All staff" on
   *  staff sections / everyone elsewhere. */
  roles?: string;
  /** Numbered callouts for a UI section. Each becomes a badge beside the shot. */
  steps?: string[];
  /** Prose paragraphs for a concept section (`noShot`) — rendered full-width. */
  prose?: string[];
  /** Optional caveats / examples rendered as a highlighted note block. */
  notes?: string[];
  /** "If X isn't working…" box. */
  troubleshooting?: Troubleshoot[];
  /** Concept page: no screenshot, full-width prose. Skipped by the capturer. */
  noShot?: boolean;
  /** Built-in animated diagram (concepts): rendered by the builder. */
  diagram?: "lifecycle" | "funding" | "comms" | "org";
  /** Interactive stepper: click-through states. Shots come from the capture
   *  ACTIONS registry (one action per section id producing --1, --2, …). */
  stepper?: StepperStep[];
  /** Screen recording (docs/internal/help-videos/<portal>/<id>.webm),
   *  produced by video.spec.ts. */
  video?: { caption: string };
  capture?: {
    /** Selector to wait for before shooting (content settled). */
    waitFor?: string;
    /** Click this from `route` to reach a detail page, then shoot that. */
    clickToDetail?: string;
    /** Click these in order (for two-hop drills, e.g. documents → invoice). */
    clickSequence?: string[];
    /** Full-page vs viewport. Default viewport (above the fold reads best). */
    fullPage?: boolean;
  };
};

export type Faq = { q: string; a: string };
export type Part = { name: string; blurb: string; sections: Section[]; faq?: Faq[] };
export type Manual = { title: string; subtitle: string; parts: Part[] };

// ── Part 0 — How it works (concepts, no screenshots) ─────────────────────────
const concepts: Section[] = [
  {
    id: "overview",
    title: "How AI Garage fits together",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "The big picture: one system, two front doors.",
    prose: [
      "AI Garage is a single platform with two sides. The staff portal is the garage's back office — bookings, the workshop job board, invoicing, customers and settings. The customer portal is what a vehicle owner sees: their vehicles, MOT and service due dates, quotes to approve, invoices to pay and any membership plan.",
      "The two sides share one database, so work flows through automatically. When a customer books online, it lands on the garage's calendar. When the garage completes a job and raises an invoice, it appears in the customer's portal ready to pay. Nobody re-types anything.",
      "Each garage business is an 'organisation' and reaches its portal on its own web address (e.g. smith-motors.ai-garage.co.uk). An organisation can have several branches; staff switch their active branch from the top bar, while customers register once and are recognised at every branch.",
    ],
    notes: [
      "Rule of thumb: customers book, approve and pay; staff do the work and send the quotes and invoices. Everything a customer sees is produced by a staff action on the other side.",
    ],
  },
  {
    id: "lifecycle",
    title: "From booking to paid — the journey of a job",
    persona: "public",
    route: "",
    noShot: true,
    diagram: "lifecycle",
    purpose: "The end-to-end flow every visit follows, with an example.",
    prose: [
      "1. Booking. A customer books online, the garage books them in, or the AI receptionist takes the booking. An online booking is confirmed straight away. If the customer pays online for it, it shows as 'Payment pending' until they have paid, then 'Scheduled'.",
      "2. Job. On the day, staff turn the booking into a 'job' on the workshop board and assign a bay and a mechanic. Parts and labour are added as line items as the work happens.",
      "3. Quote (if needed). If the mechanic finds extra work, they send the customer a quote, with a short video if it helps. The customer approves or declines it from the link in the message or from their portal before that work goes ahead.",
      "4. Invoice. When the job is finished, staff raise an invoice from it. VAT, any plan discount and any membership credit are calculated automatically.",
      "5. Paid. The customer pays by card from the invoice link or their portal, or in person. The invoice changes to 'Paid' and feeds the garage's revenue and reports.",
    ],
    notes: [
      "Example: Charlie books an MOT. The garage runs it, spots a worn brake disc, and sends a £140 quote with a short video. Charlie approves it by phone, from the link. The garage fits the brakes, raises one invoice for the MOT + brakes, and Charlie pays by card — all without a phone call.",
    ],
  },
  {
    id: "org-roles",
    title: "Branches, roles & who sees what",
    persona: "public",
    route: "",
    noShot: true,
    diagram: "org",
    purpose: "How a multi-branch garage is structured, and what each role can do.",
    prose: [
      "The organisation is the account; each branch (location) is a workspace inside it. Everything operational — bookings, jobs, bays, invoices — belongs to a branch. Staff pick their active branch from the top-bar switcher and every page re-scopes to it.",
      "Org-level roles. Owner and admin can act in every branch and manage settings, the team and billing. Accountant is finance-only: dashboards, revenue, invoices, finance and reports across all branches, with no operational pages at all — ideal for a bookkeeper.",
      "Branch staff. Everyone else belongs to one or more branches with a branch role (manager, service advisor, mechanic…). What they can open depends on their permissions, not their job title. Each role comes with a ready-made set, and an owner or admin can change it for one person on the Team page. A page someone can't access simply doesn't appear in their navigation.",
      "Customers are org-wide: registering at one branch registers them with the whole garage group. Each customer has a home branch (used for reminders and marketing), while their vehicles remember the branch that services them.",
    ],
    notes: [
      "If a teammate says a page is 'missing', it's almost always a role or permission — an owner or admin can change it on the Team page.",
    ],
  },
  {
    id: "payments",
    title: "Payments, deposits & finance",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "How money moves — and who holds it.",
    prose: [
      "Card payments run through Stripe. Crucially, the garage is the 'merchant of record' — money goes directly into the garage's own connected Stripe account, never through AI Garage. AI Garage takes a fee from each card payment: 2% on Starter, 1% on Pro and nothing on Growth. Stripe's own charge is separate. This keeps the garage in control of its takings, refunds and chargebacks.",
      "Paying for a booking. When a service has a price and the garage takes card payments, a customer who books online pays the full price then, unless their plan covers it. There is no deposit on bookings.",
      "Deposits on quotes. A garage can ask for a deposit when a customer approves a quote online. The percentage is set in Settings → Payments & Quotes, for every quote or only quotes of a set value or more. The deposit is taken off the final invoice.",
      "No-show protection. If the garage sets a no-show fee, a customer who books on the public booking page without paying is asked to save a card. Nothing is charged then, and the booking stands even if they skip it. If they don't turn up, staff can choose to charge the fee. It is never automatic.",
      "Spread the cost. On larger invoices the garage can offer regulated finance (e.g. Bumper) so the customer pays in instalments. The customer applies in a few taps from the invoice; the garage is still paid in full.",
    ],
    notes: [
      "Refunds are issued by the garage from its own Stripe account. AI Garage never holds customer funds, so a refund is always the garage's to make.",
    ],
  },
  {
    id: "memberships",
    title: "Membership plans — how prepaying works",
    persona: "public",
    route: "",
    noShot: true,
    diagram: "funding",
    purpose: "How prepaid service plans work — and why they're fair to both sides.",
    prose: [
      "A plan (e.g. 'Complete Care': one MOT + one service a year, plus 10% off everything else) is a prepayment, not credit. The customer pays monthly or yearly, and the included services are drawn down as they're used.",
      "Included services are free at the point of booking only once the customer has paid in enough to cover them. Until then, or once the period's allowance is used, the plan's everyday discount applies instead. This keeps the garage from ever being out of pocket and keeps the plan a simple prepayment in law.",
      "When it starts. Included services start 12 months after joining. If the customer joined right after a full service and MOT, staff can start them sooner from the customer's page; they are then free as soon as enough has been paid in.",
      "Renewal reminders. Plans renew by themselves, so the customer gets an email first. On a yearly plan it goes about 30 days and again about 10 days before each renewal. On a monthly plan it goes about 10 days before every sixth payment. After a yearly renewal, another email says they have 14 days to change their mind. These emails can't be switched off.",
      "Cancelling. There is no minimum term and no notice period, for any customer. The customer presses Cancel plan under Plans in their portal, and the plan stops straight away. They are refunded what they have paid in, minus the normal price of any included services they have used.",
    ],
    notes: [
      "Example: a member on 'Complete Care' books their included MOT. If their payments cover it, they pay £0 and the allowance shows 'MOT 0 of 1 left'. A second MOT in the same year falls back to the 10% member price.",
    ],
  },
  {
    id: "comms",
    title: "Messages to customers — what sends, when, and from which branch",
    persona: "public",
    route: "",
    noShot: true,
    diagram: "comms",
    purpose: "Every automatic email/SMS in one map, so nothing surprises you.",
    prose: [
      "Event messages follow the work: a booking confirmation, a quote link or an invoice is sent by the branch where that work happens, with that branch's name and address on it — so a customer of a multi-branch group always knows which site to attend.",
      "Scheduled messages follow the customer: MOT/service reminders and marketing campaigns go out from the customer's home branch, and each customer is contacted once even if their vehicles are serviced at several branches.",
      "One reminder covers everything. If a customer has several cars, or an MOT and a service due together, they get one message listing it all, as long as those reminders are set to the same time of day. An MOT or service the car is already booked in for is left out. If the car is booked in for something else first, the message offers to do the work while it's there.",
      "Channels. Messages go by email, text (SMS) or WhatsApp. There is nothing for the garage to connect. A customer can pick one channel under 'Send my reminders by' in their portal Settings, or staff can set 'Send reminders by' when editing the customer. It applies to MOT, service, road tax and booking reminders. If that channel can't be used, another one is tried. With no choice made, reminders go on every channel switched on in Automations that the customer has details for.",
      "Replies. When a customer replies to an email, it goes to that branch's reply address, set by an owner or admin in Settings → Branches ('Email for customers' replies'). If a branch has none, nobody receives the reply, and the email tells the customer to call the garage instead.",
      "Marketing consent. Essential service messages (reminders, confirmations) send regardless of marketing consent; campaigns respect the customer's marketing opt-in.",
      "Overdue invoices get automatic reminders by email; quotes waiting for an answer get reminders the same way the quote was sent, on the schedule in Settings → Payments & Quotes; completed visits can trigger a feedback request with the garage's Google review link. How often each of these can reach a customer is set out in 'How often customers hear from you'.",
    ],
    notes: [
      "Customers can change their marketing consent in their portal Settings. Staff with the Customers permission can change it too, under Compliance on the customer's page. Only tick it when the customer has agreed.",
    ],
  },
  {
    id: "message-cadence",
    title: "How often customers hear from you",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "The schedule and the limits for every automatic message, so customers are kept informed without being nagged.",
    prose: [
      "Booking confirmations, quote reminders and service plan renewal reminders go out on every plan. The other messages here need Pro or above: MOT, service and road-tax reminders, overdue invoice reminders, feedback requests and deferred-work follow-ups. If a trial or subscription ends they stop, and they start again with the same on/off choices on an upgrade.",
      "MOT, service and road-tax reminders go out 30 days before the due date by default (change the number of days, the channels and the time of day per branch in Automations). The same reminder never goes to the same vehicle on the same channel twice within 30 days. No reminder goes out for an MOT or service the car is already booked in for.",
      "Booking confirmations go the day before the booking. Quote reminders go 3 and 7 days after a quote is sent, between 8:00 and 20:00, up to 2 reminders by default (Settings → Payments & Quotes). If a reminder window is missed, only one catch-up reminder goes, never a burst.",
      "Overdue invoice reminders go by email at 1, 7 and 14 days overdue: three reminders at most, then they stop. Each one also waits for the gap before it, so an invoice that is already several weeks overdue gets its first reminder, the second 6 days later and the final one 7 days after that, never three days in a row. Reminders stop as soon as the invoice is paid, and a customer never gets two on the same day. Trade account customers get one reminder covering all their overdue invoices instead of one per invoice.",
      "Feedback requests follow completed visits: at most one per customer every 30 days, sent on one channel, and never about a visit more than 14 days ago.",
      "Deferred-work follow-ups go 14 and 30 days after a repair was declined or advised (change the stages on the Automations card). A follow-up is held back if the customer had any other automatic message in the previous 7 days, so messages never stack up. They are marketing, so they only go to customers who have agreed to marketing messages, with an unsubscribe link. AI Garage is switching these on gradually, so they may not be on for your garage yet.",
      "Tyre-care suggestions only go when a member of staff approves them. They're blocked if the customer had any automatic message in the last 30 days, and are limited to 6 a year. Like campaigns and win-back offers, they're marketing, so they only go to customers who have agreed to marketing messages. If Tyre care isn't in the staff menu, it isn't on for your garage yet.",
    ],
    notes: [
      "Apart from service plan renewal reminders, none of these messages go out while a branch isn't live yet. On the day it goes live, a first-day limit spreads out anything that was waiting.",
      "Invoices that were already overdue when the branch went live are not chased automatically, unless the owner chose to on the Go-live screen. Collect that older debt by hand. Sample (sandbox) invoices are never chased.",
    ],
  },
  {
    id: "signs",
    title: "Badges & signs — what they mean",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "A quick key to the colours and symbols across the app.",
    prose: [
      "Due-date badges (vehicles). Red = overdue. Amber = due within 30 days. Grey = later. They appear on MOT, service and road-tax dates so the most urgent vehicle stands out at a glance.",
      "The EV / high-voltage sign (⚡). On a job, '⚡ HV' means the vehicle is electric or hybrid, with dangerous high-voltage systems. It is set from the DVLA fuel type when the job starts, and staff can switch it on or off on the job. Only technicians with an in-date IMI TechSafe level 2 or above should work on it. The job shows a warning if the person assigned doesn't have one, but doesn't stop the work. Levels are set on the Team page and listed in Settings → Compliance.",
      "Booking & job statuses. Bookings go from Scheduled to In progress to Complete, or end as Cancelled or No show. 'Payment pending' means the customer hasn't finished paying online. Jobs go from In progress to 'Done, not invoiced' to Invoiced. Quotes go from Draft to Pending, then Approved, Declined, Expired or Cancelled. Invoices go from Draft to Sent to Paid, and show as Overdue after the due date.",
      "Coverage labels (member booking). 'Included in your plan' means £0 to pay; 'member price' means the plan discount has been applied to the amount shown.",
    ],
  },
  {
    id: "plan-features",
    title: "What needs Pro or Growth",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "Which features come with each AI Garage plan, and the fee on card payments.",
    prose: [
      "Starter (free, 1 branch). Bookings, jobs, quotes, invoices, card payments, the customer portal and vehicle lookups all work on Starter. Of the automatic messages, booking confirmations, quote reminders and service plan renewal reminders are included. Staff can still send MOT and service reminders themselves from the Reminders page. The fee is 2% of each card payment.",
      "Pro (up to 3 branches). Adds the accounting link to Xero, QuickBooks or Sage, marketing campaigns, and the other automatic messages: MOT, service and road tax reminders, overdue invoice reminders, feedback requests and deferred-work follow-ups. The fee is 1%.",
      "Growth (7 branches, and more for an extra monthly price each). Adds the AI receptionist. There is no AI Garage fee on card payments.",
      "AI help, such as drafting a message, works on every plan, with a monthly amount that grows with the plan: about 50 uses on Starter, 2,500 on Pro and 7,500 on Growth.",
      "If a trial or a paid plan ends, the Pro and Growth features stop and the fee goes back to 2%. Bookings, jobs, invoices and payments carry on as before.",
    ],
    notes: [
      "The owner can see the current plan, compare prices and change plan in Settings → Billing.",
      "Stripe's own charge for each card payment is separate, and applies on every plan.",
    ],
  },
  {
    id: "integrations",
    title: "Integrations — what plugs in",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "The outside services the garage can connect, and what each does.",
    prose: [
      "Stripe — card payments, deposits and payouts, straight into the garage's own account. An owner or admin connects it in Settings → Payments & Quotes.",
      "Xero, QuickBooks or Sage — accounting, on Pro and Growth. Connect one in Settings → Integrations and invoices, payments and refunds sync across so the books stay tidy without double entry — the digital link Making Tax Digital expects.",
      "DVLA & DVSA — UK vehicle data. Enter a registration and the make/model, MOT history and recalls are pulled in automatically; MOT due dates are kept fresh.",
      "Text messages and WhatsApp — for reminders, booking confirmations, quotes and the AI receptionist's replies. AI Garage provides these, so there is nothing to connect.",
      "Email — quotes, invoices, reminders and feedback requests, sent in the garage's name. AI Garage provides this too. Add a reply address for each branch in Settings → Branches.",
      "Passkeys — staff can sign in with a fingerprint, face or security key instead of a password. Customers don't have passkeys: they sign in with an email link or a password.",
    ],
    notes: [
      "Stripe and accounting are optional. The app works without them; connecting each one removes manual work (e.g. no re-keying invoices into the accounting package — re-keying is also the thing Making Tax Digital rules don't allow).",
    ],
  },
  {
    id: "getting-help",
    title: "Getting help — the support widget",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "Where staff go when something's unclear, broken or missing.",
    prose: [
      "Every staff page has a Support button (the life-ring, top right, next to the bell). It opens a small panel where you can ask Val, AI Garage's AI helper. Val answers from this manual and from the garage's own settings — opening hours, connected integrations, services — and it respects roles, so it will never reveal something the signed-in person couldn't see in the app.",
      "The account owner can also ask Val to change settings, for example 'change Saturday hours to 9 to 1' or 'ask for a 20% deposit on quotes over £500'. It shows a card with the new value and the current one, and nothing changes until the owner presses Apply. Undo puts it back. AI Garage switches this on, so it may not be on for your garage yet.",
      "Where that is on, it can also pick up setup steps that were skipped or didn't work: look up the company on Companies House, draft team invites (each one is only emailed when the owner presses Send), and show buttons to connect Stripe or accounting, upload a logo or import customers.",
      "When Val can't help, 'Still stuck? Raise a ticket' sends the question to the AI Garage team with helpful context attached automatically (the page you were on, your branch and role, and an optional screenshot you can switch off).",
      "Replies land back in the widget and by email; the launcher shows a red badge when there's an unread reply. Bugs, questions and feature requests all go through the same place — feature requests the team adopts are marked 'planned' on your ticket.",
    ],
    notes: [
      "The fastest bug reports include what you were doing, what you expected and what happened instead — the widget attaches the technical context for you.",
    ],
  },
];

const conceptsFaq: Faq[] = [
  { q: "Do customers need the app installed?", a: "No — the customer portal is a website. Customers use the link the garage sends (or the garage's own web address) on any phone or computer." },
  { q: "Can one person work at two branches?", a: "Yes. A staff member can belong to several branches and switches between them with the top-bar branch selector. Owners, admins and accountants see every branch automatically." },
  { q: "Who holds the money when a customer pays?", a: "The garage. Payments go straight into the garage's own Stripe account — AI Garage never holds funds. It takes a fee from each card payment: 2% on Starter, 1% on Pro and nothing on Growth." },
  { q: "What happens if we disconnect Stripe or our accounting package?", a: "Past data is untouched. Customers simply can't pay online (Stripe) or invoices stop syncing (Xero/QuickBooks/Sage) until you reconnect it in Settings (Payments & Quotes for Stripe, Integrations for accounting) — and anything issued in the meantime backfills automatically once reconnected." },
  { q: "Can staff change a customer's marketing consent?", a: "Yes, with the Customers permission: open the customer and use Compliance. Customers can also change it in their portal Settings. It covers marketing only; booking messages and MOT reminders are sent either way." },
  { q: "Where do customers' email replies go?", a: "To the branch's reply address, set in Settings → Branches. If the branch has none, nobody receives them, and the email tells the customer to call instead." },
  { q: "Why can't a colleague see a page I can see?", a: "Roles and permissions. Pages a person can't access are hidden from their navigation entirely. An owner or admin can change their permissions on the Team page." },
];

// ── Part 1 — Customer guide ──────────────────────────────────────────────────
const customer: Section[] = [
  {
    id: "register",
    title: "Create your account",
    persona: "public",
    route: "/register",
    purpose: "Register once with your garage to see your vehicles, bookings and invoices in one place.",
    steps: [
      "Enter your full name and email. Your phone number is optional, but the garage needs one to text you.",
      "If the garage has several branches, choose your preferred branch, the one you usually visit.",
      "Choose a password of at least 12 characters and press 'Create account'.",
      "Open the email we send you and press the link. It confirms your email and signs you in.",
    ],
    notes: [
      "One account covers every branch of the same garage group, so you don't register twice.",
      "If the garage already has your email on its books, use the same one. Your cars and invoices will be there when you first sign in.",
      "You can't add a car to your account yourself. If yours is missing, contact the garage and they will add it. A car you type in when you book online while signed out is added to your record too.",
    ],
    troubleshooting: [
      { problem: "\"An account already exists for this email\"", fix: "You've registered before, so sign in instead. If you've forgotten the password, use the email link." },
      { problem: "The confirmation link has expired", fix: "On the sign-in page choose Email link and enter your email. The new link confirms your account and signs you in." },
      { problem: "Your dashboard says \"No vehicles on file yet\"", fix: "Contact the garage with your registration and they will add the car. You can still book in the meantime." },
    ],
  },
  {
    id: "login",
    title: "Sign in",
    persona: "public",
    route: "/login",
    purpose: "Get back into your account with a link we email you, or with your password.",
    steps: [
      "Choose 'Email link' to be sent a sign-in link, or 'Password' if you remember yours.",
      "Enter your email, and your password if you chose that tab.",
      "Press 'Email me a link' and open the link in the email, or press 'Sign in'. Either way you land on your dashboard.",
    ],
    notes: [
      "The email link works on any phone or computer, not only the one you asked from. It works once and lasts 1 hour.",
      "You are signed out 12 hours after signing in, to keep your account safe.",
    ],
    troubleshooting: [
      { problem: "The email link never arrives", fix: "Check your spam or junk folder and that the address is spelled right. Then ask for a new link and use the newest email, because older links stop working." },
      { problem: "Forgotten password", fix: "Press 'Forgot password?' on the Password tab, or use the Email link tab, which needs no password." },
    ],
  },
  {
    id: "dashboard",
    title: "Your dashboard",
    persona: "customer",
    route: "/dashboard",
    purpose: "Your home screen: what needs doing next, your vehicles, your bookings and your invoices.",
    steps: [
      "The 'Next up' box shows the most urgent thing, such as an MOT that is due with times you can book, or a quote waiting for your answer.",
      "Each car under 'Your vehicles' has a label, such as 'MOT overdue', 'Service in 12 days' or 'Nothing due'. Red means overdue and amber means due within 30 days.",
      "Tap a car to see its MOT expiry, service and road tax dates, and to open its MOT history.",
      "'Upcoming' lists your bookings. You can change, cancel or pay for one here.",
      "Use 'Book an appointment' to make a new booking, or 'Diagnose a problem' if the car isn't right and you don't know why.",
      "'Recent invoices' is lower down the page. Press 'See all invoices' for the rest.",
    ],
    notes: ["'No dates yet' means the garage has no MOT, service or tax date for that car. It doesn't mean nothing is due."],
  },
  {
    id: "mot-history",
    title: "MOT history",
    persona: "customer",
    route: "/dashboard",
    capture: { clickSequence: ["button:has-text('AB19 CDE')", "a[href*='/dashboard/mot/']"] },
    purpose: "The official MOT test history for a vehicle, including past advisories.",
    steps: [
      "Tap a car on your dashboard, then press 'View full MOT history'.",
      "Each past test shows pass or fail, the mileage, and any advisory or failure items.",
      "Look for advisories that come up more than once, because they can become failures. Press 'Book an appointment' to get them sorted.",
    ],
    notes: ["This is the same record as on GOV.UK. A new car has no history until its first MOT, which is due when it is three years old."],
  },
  {
    id: "book-online",
    title: "Book without an account",
    persona: "public",
    route: "/book",
    purpose: "Book a visit from the garage's web page, with no need to register or sign in.",
    steps: [
      "Open the garage's web page and press 'Book now'. Some garages also have the booking form on their own website.",
      "Choose the branch if there is more than one. Enter your registration and press 'Find my car' to fill in the details, or skip the registration.",
      "Choose a service. You'll see its price, or 'Quote on arrival'.",
      "Pick a date and time. Times that are crossed out are already booked.",
      "Enter your name and email. A phone number is optional. Then confirm the booking, or pay if the garage asks for payment online.",
    ],
    notes: [
      "Your booking is confirmed straight away and we email you the details. If you have to pay online, your time is held for 30 minutes while you do.",
      "Some garages ask to save a card in case you miss the visit without telling them. Your booking stands even if you skip this.",
      "To change or cancel it online, create an account with the same email address. You can also contact the garage.",
      "If you have a plan, sign in before you book so that your included services and member price apply.",
    ],
    troubleshooting: [
      { problem: "'Find my car' doesn't find your car", fix: "Check the registration, or carry on without it. The garage can fill in the details when you arrive." },
    ],
  },
  {
    id: "book",
    title: "Book an appointment",
    persona: "customer",
    route: "/dashboard/book",
    purpose: "Book a visit from your account: choose the car, the type of appointment and a time.",
    steps: [
      "Choose the branch, if the garage has more than one, and the vehicle.",
      "Choose the appointment type. The price is shown where there is one.",
      "Pick a date and time. Times that are crossed out are already booked, and closed days are marked ✕.",
      "Add a note if there's anything the garage should know, then press 'Confirm'. Your booking is confirmed straight away and we email you the details.",
      "If the button says 'Pay', pay by card to confirm the booking. We hold your time for 30 minutes while you pay.",
    ],
    notes: [
      "If your plan covers the service, you'll see 'Included in your plan' and pay nothing. If it doesn't, you'll see your member price where the plan has one.",
      "You can only choose cars already on your account. For another car, choose 'No specific vehicle' and give the registration in the notes, or use the garage's public booking page.",
    ],
    troubleshooting: [
      { problem: "The date you want isn't offered", fix: "The branch is closed that day. Pick another day or contact the garage." },
      { problem: "You left before paying", fix: "Open your dashboard and press 'Complete payment' on the booking. After 30 minutes someone else can take the time." },
      { problem: "A plan service isn't showing as included", fix: "Either your payments don't cover it yet or you've used this period's allowance. The Plans page shows what you have left. 'Membership plans' in How it works explains the rule." },
    ],
  },
  {
    id: "booking-changes",
    title: "Change or cancel a booking",
    persona: "customer",
    route: "/dashboard",
    noShot: true,
    purpose: "Move a booking, cancel it, add it to your calendar, or confirm you're coming.",
    prose: [
      "To change the time. On your dashboard, find the booking under 'Upcoming' and press 'Change time'. Pick a new time and press 'Confirm'. The new time is booked straight away and the garage is told.",
      "To cancel. Press 'Cancel booking', then 'Cancel appointment'. If you paid online, a refund is due and the garage will arrange it with you.",
      "To add it to your calendar. Press 'Add to calendar' to save the visit to your phone or computer calendar.",
      "To confirm you're coming. The garage may message you the day before. Open the link and press 'Confirm booking'. If the time no longer suits you, press 'I need a different time' and the garage will contact you. Your booking stays as it is until then.",
    ],
    notes: [
      "We email you each time a booking is changed or cancelled, and may text you too if the garage has your mobile number.",
      "If you booked without an account, create one with the same email address and your booking will be there.",
    ],
    troubleshooting: [
      { problem: "There is no 'Change time' or 'Cancel booking' button", fix: "Once work on the car has started, you can't change the booking online. Call the garage." },
      { problem: "The link in the day-before message doesn't work", fix: "It stops working once the visit has passed or the booking has been changed. Your dashboard shows the current time." },
    ],
  },
  {
    id: "diagnose",
    title: "Diagnose a problem",
    persona: "customer",
    route: "/dashboard",
    noShot: true,
    purpose: "Describe what the car is doing and get an idea of the cause before you book.",
    prose: [
      "On your dashboard, open 'Diagnose a problem'. Choose the car if you have more than one, describe what it is doing in your own words, then press 'Get AI diagnosis'.",
      "You'll see how urgent it looks, the likely causes, a rough cost and what to do next. 'Urgent' means don't drive the car. 'Soon' means book within two weeks. Press 'Book an appointment' to get it looked at.",
    ],
    notes: [
      "The answer comes from AI, which hasn't seen the car. Treat the cause and the cost as a guide. The garage will check the car and give you a proper price.",
      "You need at least one car on your account to use this.",
    ],
  },
  {
    id: "quotes",
    title: "Quotes",
    persona: "customer",
    route: "/dashboard/quotes",
    purpose: "Work the garage has recommended and priced, waiting for your decision.",
    steps: [
      "Quotes that need an answer are under 'Awaiting your response'. Older ones are under 'History'.",
      "Open a quote to see each item, the total, and the inspection video if there is one.",
      "Approve it, decline it, or ask the garage a question first.",
    ],
    notes: ["The garage also sends each quote as a link by email, text or WhatsApp. The link opens the quote without signing in."],
  },
  {
    id: "quote-detail",
    title: "Reviewing a quote",
    persona: "customer",
    route: "/dashboard/quotes",
    capture: { clickToDetail: "a[href*='/dashboard/quotes/']" },
    video: { caption: "Watch: opening a quote, reviewing the items and approving it — about 20 seconds." },
    purpose: "Everything you need to decide on a quote, in your account or from the link you were sent.",
    steps: [
      "Check each item and its price, and watch the inspection video if there is one.",
      "Not sure about something? Press 'Ask a question' and the garage will get back to you.",
      "Press 'Approve quote' to go ahead, or 'Decline'. You can say why, but you don't have to.",
      "If the garage asks for a deposit, pay it by card. If you left before paying, open the quote again and press 'Pay deposit'.",
    ],
    notes: [
      "To approve only some of the work, use the link the garage sent you. Tick the items you want and the total changes to match. In your account you approve the whole quote.",
      "On the link you type your full name and tick a box to authorise the work. You can also download the quote as a PDF, and the garage may offer 'Spread the cost'.",
      "After you approve from the link, you can book a time online if the garage offers one.",
    ],
    troubleshooting: [
      { problem: "The quote has expired", fix: "Quotes last for a set number of days. Ask the garage to send it again. The price may have changed." },
    ],
  },
  {
    id: "extra-work",
    title: "Approving extra work during a job",
    persona: "customer",
    route: "",
    noShot: true,
    purpose: "What to do when the garage finds something else while your car is in.",
    prose: [
      "If the garage finds more work than you agreed to, it sends you a link. No sign-in is needed. Nothing extra happens until you decide.",
      "The page says 'The work needs your OK to continue'. It shows what you approved before, the new total, and marks each added item 'New'.",
      "To go ahead, type your full name, tick the box and press 'Approve new total'. If you don't want it, press 'Decline the extra work'. The garage won't do it, and may call you to talk through the options.",
      "The garage may send a quote for the extra work instead. That works the same way as any other quote, and you can tick only the items you want.",
    ],
    notes: ["The garage can't finish until it hears from you, so a quick answer gets your car back sooner. Call them if you'd like to talk it through."],
  },
  {
    id: "history",
    title: "Service history",
    persona: "customer",
    route: "/dashboard/history",
    purpose: "A record of the work done on all your vehicles.",
    steps: [
      "Jobs are grouped by vehicle, newest first.",
      "Open a job to see the work carried out, any inspections and quotes that went with it, and your tyre tread readings if they were taken.",
    ],
  },
  {
    id: "documents",
    title: "Documents",
    persona: "customer",
    route: "/dashboard/documents",
    purpose: "One place for your invoices, inspection reports, service records and MOT links.",
    steps: [
      "Your papers are grouped into invoices, inspection reports, service records and MOT history.",
      "Open an invoice to see it or pay it. An inspection report opens the quote it belongs to, with its video.",
      "MOT history links open the official GOV.UK record.",
    ],
  },
  {
    id: "invoice",
    title: "Invoices & paying",
    persona: "customer",
    route: "/dashboard/documents",
    capture: { clickToDetail: "a[href*='/invoice/']" },
    purpose: "See an invoice in full and pay it by card.",
    steps: [
      "Check the items, the VAT and any plan discount. If you've paid some of it, you'll see 'Already paid' and 'Still to pay'.",
      "Press 'Pay now' to pay by card.",
      "If you see 'Spread the cost', you can pay in interest-free monthly instalments with Bumper. Bumper runs a soft credit check, which doesn't affect your credit score.",
      "Press 'Print / Save PDF' to keep a copy.",
    ],
    notes: ["Plan services and member discounts are taken off before you pay. There is no code to enter."],
    troubleshooting: [
      { problem: "Card payment failed", fix: "The invoice stays open, so press 'Pay now' and try again or use another card. If it keeps failing, ask your bank. You can also pay at the garage." },
      { problem: "'Spread the cost' isn't showing", fix: "It only appears if the garage offers it, the amount is large enough, and the garage has your email and mobile number. Ask the garage." },
    ],
  },
  {
    id: "plans",
    title: "Plans & membership",
    persona: "customer",
    route: "/dashboard/plans",
    purpose: "Join a service plan, see what you have left, or cancel.",
    steps: [
      "'Your memberships' shows each plan you're on, what is included and how much is left, such as 'MOT: 0 of 1 left'.",
      "'Available plans' shows the plans you can join. Read 'Before you subscribe', then choose to pay monthly or yearly.",
      "To leave, press 'Cancel plan'. It stops straight away, and you get back what you've paid minus the normal price of any included services you've used.",
    ],
    notes: [
      "The garage can also send you an invite link to a plan. It shows the plan and its terms, and you can join and pay by card without signing in. The link lasts 14 days.",
      "An included service is free once your payments cover its normal price. From 12 months after you join it is free either way, and some garages start sooner. Until then you pay, with your member discount if the plan has one.",
      "There is no minimum term. We email you before a renewal: on a yearly plan about a month before and again about a week before, and on a monthly plan about a week before every sixth payment.",
      "You have 14 days to change your mind after you join, and again after each yearly renewal. We email you when a yearly plan renews.",
    ],
    troubleshooting: [
      { problem: "Your plan says 'On hold'", fix: "A payment didn't go through. Contact the garage to sort it out." },
      { problem: "The invite link has stopped working", fix: "Ask the garage for a new one, or sign in and join from the Plans page." },
    ],
  },
  {
    id: "settings",
    title: "Settings",
    persona: "customer",
    route: "/dashboard/settings",
    purpose: "Choose how the garage contacts you, and your home garage.",
    steps: [
      "Turn 'Marketing emails' and 'Marketing texts (SMS)' on or off. Texts need a mobile number on file.",
      "Under 'Send my reminders by', choose email, WhatsApp or text message, or leave it on any way the garage uses. This covers MOT, service, road tax and booking reminders.",
      "Press 'Save preferences'.",
      "If the garage has several branches, choose your 'Home garage'. Your reminders come from that branch.",
    ],
    notes: [
      "Turning marketing off doesn't stop reminders, or messages about your bookings, jobs and invoices.",
      "If the garage can't reach you the way you chose, it uses another way so that you don't miss a reminder.",
    ],
  },
  {
    id: "health-check-report",
    title: "Your vehicle health check report",
    persona: "customer",
    route: "",
    noShot: true,
    purpose: "What the garage found when it checked your car, with photos, and how to approve the work.",
    prose: [
      "After a health check the garage can send you a link to your car's report. No sign-in is needed. Each item is marked urgent (red), advisory (amber) or checked OK, with photos and a price where there is work to do. It also lists anything that wasn't checked.",
      "To go ahead, untick anything you don't want, type your full name, tick the box and press 'Approve'. You may be asked for a deposit. Press 'Decline all' if you don't want any of it done.",
      "The garage keeps a record of what you decline, so it can be looked at again next time. The report shows a date to answer by.",
    ],
    notes: ["Not every garage has health checks yet, so you may not get one of these reports. Prices on the list are before VAT."],
  },
  {
    id: "buying-a-car",
    title: "Inspection of a car you want to buy",
    persona: "public",
    route: "/book",
    noShot: true,
    purpose: "Have the garage check a used car before you pay for it, and read the report.",
    prose: [
      "If the garage offers this, choose the inspection as the service when you book. You can do it with or without an account. Enter the registration of the car you want to buy, not your own.",
      "Some garages can go to the seller. You give the seller's address, name and phone number, and you see any call-out fee before you confirm. There is no lift at the seller's address, so parts such as the underside can't be fully checked.",
      "Before you book, you tick a box to say the seller has agreed. You have 14 days to cancel, but not once the inspection has been done. A call-out fee isn't refunded if the mechanic has already set off.",
      "The garage sends you a link to the report. The top line says 'No major problems found', 'Problems to negotiate on' or 'Serious problems found'. Below that are the problems with photos and rough costs including VAT, what couldn't be checked, and the MOT, mileage and recall history.",
      "If you buy the car, press 'I bought this car' on the report. The car goes into your account, and you can ask the garage for a quote to put things right.",
    ],
    notes: [
      "The report doesn't tell you whether the car has finance owing, has been stolen or has been written off. Get a separate history check for that.",
      "The car isn't added to your vehicles unless you buy it.",
    ],
  },
  {
    id: "tyre-care-message",
    title: "Tyre-care suggestions from your garage",
    persona: "customer",
    route: "",
    noShot: true,
    purpose: "Why your garage might suggest a tyre rotation or alignment check, and how to book or opt out.",
    prose: [
      "If your garage uses tyre care, they may message you when your tyres are due a rotation or your wheel alignment is worth checking. Every message says why: for example, your estimated mileage since the last rotation, uneven wear measured at your last visit, or an MOT advisory. Someone at the garage read and approved it before it was sent.",
      "Tap Book it in to go straight to the garage's booking page with the service already chosen.",
      "These suggestions count as marketing, so you only get them if you agreed to marketing messages. Each one has an unsubscribe link where you can stop marketing emails, texts or both. Opting out doesn't affect messages about your bookings, jobs and invoices, or reminders you asked for, such as your MOT reminder.",
    ],
    notes: [
      "Not every garage has tyre care yet, so you may not get these.",
      "You'll get at most one automated message from the garage in any 30 days, and no more than six tyre-care suggestions a year.",
    ],
  },
  {
    id: "feedback-messages",
    title: "Leaving feedback and unsubscribing",
    persona: "public",
    route: "",
    noShot: true,
    purpose: "Tell the garage how a visit went, or stop its marketing messages.",
    prose: [
      "To leave feedback. After a visit the garage may send you a link that asks 'How did we do?'. Choose 1 to 5 stars, add a comment if you like, and press 'Submit feedback'. The link works once. If you give 4 or 5 stars, you may also be offered the garage's Google review page.",
      "To unsubscribe. Press the unsubscribe link in any marketing email or text. You can stop marketing emails, marketing texts or everything. No sign-in is needed. You can also change this in Settings.",
    ],
    notes: ["Unsubscribing doesn't stop reminders, or messages about your bookings, jobs and invoices."],
  },
  {
    id: "account",
    title: "Your account (trade & fleet)",
    persona: "customer",
    route: "/dashboard/account",
    purpose: "For account customers: your balance, open invoices and monthly statement.",
    steps: [
      "'Balance on account' shows your open invoices plus any work waiting for the monthly invoice, and how much is late. Your payment terms and credit limit are shown too.",
      "Press 'Pay by card' to pay all your open invoices at once. The payment goes to your oldest invoices first.",
      "Each open invoice shows what is left to pay. Open one to pay it on its own.",
      "The statement shows each month's invoices and payments with a running balance. Use the arrows to look back.",
    ],
    notes: ["You only see this page if the garage has set you up as an account customer. Ask them about payment terms."],
  },
];

const customerFaq: Faq[] = [
  { q: "How do I add a car to my account?", a: "Ask the garage to add it. You can't add one yourself, but a car you enter when you book online while signed out is added to your record." },
  { q: "Is my booking confirmed straight away?", a: "Yes. If you're asked to pay online, it's confirmed when you pay, and your time is held for 30 minutes while you do." },
  { q: "Can I change or cancel a booking?", a: "Yes. On your dashboard, find it under Upcoming and press Change time or Cancel booking. Once work has started, call the garage instead." },
  { q: "Can I approve only part of a quote?", a: "Yes. Open the link the garage sent you, tick only the items you want and approve those. In your account you can only approve the whole quote." },
  { q: "Do I have to pay online?", a: "Not for an invoice. You can always pay it at the garage, and it stays open until then. Some garages do ask for payment online to confirm a booking or a quote." },
  { q: "Will I get reminded before my MOT?", a: "Most garages send MOT and service reminders as the date gets close. You can choose email, WhatsApp or text in Settings. If yours hasn't reminded you before, ask them." },
  { q: "Can I stop marketing messages but keep reminders?", a: "Yes. Turn off marketing emails and texts in Settings. Reminders and booking messages still arrive because they're about your vehicle." },
  { q: "How often will the garage message me?", a: "Only when there's a reason. You'll get an MOT, service or tax reminder about a month before it's due, a confirmation the day before a booking, and up to two reminders about a quote you haven't answered. If an invoice goes unpaid, there are up to three reminders spread over about two weeks, never two on consecutive days. Suggestions and offers only come if you've agreed to marketing, and the garage's system spaces its automatic messages out so they don't pile up." },
  { q: "How do I cancel my plan?", a: "On the Plans page, press Cancel plan. It stops straight away, and you get back what you've paid minus the normal price of any included services you've used. There is no minimum term." },
  { q: "Is my card stored?", a: "Card details are held by Stripe, the payment provider. The garage and AI Garage never see the full number. Saving a card is optional and only used for what it says when you save it, such as missing a visit without telling the garage." },
];

// ── Part 2 — Staff guide (garage employees) ─────────────────────────────────
const staff: Section[] = [
  {
    id: "login",
    title: "Staff sign-in",
    persona: "public",
    route: "/staff/login",
    purpose: "Sign in to the garage's back office with your password or a passkey.",
    steps: [
      "Enter your work email and password, then press Sign in. Or press Sign in with passkey to use your face, your fingerprint or a security key. You add a passkey in your account first.",
      "If you work at more than one branch, choose a branch next. Everyone else goes straight to the dashboard.",
      "Forgotten your password? Press 'Forgot password?' and we email you a link to choose a new one.",
    ],
    notes: [
      "Two-step sign-in means using your passkey as well as your password. It covers owners, admins and accountants. For now it is a reminder at the top of the page, with a 'Set it up' link. AI Garage can make it compulsory later. Then these roles must use their passkey each time they sign in, and setting up a first passkey also needs a 6-digit code from their email.",
    ],
    troubleshooting: [
      { problem: "Signed out in the middle of a shift", fix: "You are signed out 12 hours after you sign in, however busy you are. It's a security limit, not a fault. Sign back in to carry on." },
      { problem: "Locked out, or the reset email hasn't come", fix: "Check your spam folder first. An owner or admin can also give you a sign-in link or a new password from the Team page." },
      { problem: "Lost the phone or key that holds your passkey", fix: "Sign in with your password. If you are asked for a passkey you no longer have, another owner or admin can press 'Reset two-step sign-in' for you on the Team page. Only another owner can do it for an owner. If there isn't one, contact AI Garage support." },
    ],
  },
  {
    id: "dashboard",
    title: "Staff dashboard",
    persona: "staff",
    route: "/staff",
    purpose: "Today at a glance: your day, the schedule, cars that need attention and key numbers.",
    steps: [
      "Search from any page: press the magnifying glass, or Ctrl+K (Cmd+K on a Mac), and type at least two characters of a name, registration, phone number, job, booking, quote or invoice number. Customers and vehicles come from every branch. Jobs, bookings, quotes and invoices come from the branch you're in.",
      "'My day' lists your open jobs and what's booked in for you today, registration first. It also shows the job you're clocked on to.",
      "The day schedule shows each bay's bookings on a timeline. Use '+ New booking' to add one.",
      "'Where to focus now' lists what to do first, such as invoicing finished jobs, chasing unpaid invoices and booking in cars that are due. You only see the ones your permissions let you act on.",
      "The figures, such as unpaid invoices, open jobs and quotes waiting for a reply, each open the list behind them. Deferred work, low stock and courtesy cars only appear when there is something to show. Profit, average invoice, utilisation and customer ratings are in Reports.",
      "The attention queue lists the 20 most urgent cars whose MOT or service is overdue or due soon (needs the Reminders permission). OVERDUE means the date has passed, URGENT means due within 14 days, SOON means due within 60 days, and BOOKED means the car is already coming in for it. Click a customer's name to open their record, or press 'Send reminders →'.",
      "Owners and admins can press 'Choose tiles' to pick which tiles the dashboard shows. The choice applies to everyone at every branch.",
      "Change branch with the menu in the top bar. Every figure then changes to that branch.",
    ],
    notes: [
      "What you see depends on your role and permissions. Owners and accountants get the money tiles. Mechanics see their own work first.",
    ],
    troubleshooting: [
      { problem: "Search doesn't find a job, booking, quote or invoice", fix: "It may belong to another branch. Change branch in the top bar and search again. Each group shows five results at most, so type more of the name or number." },
    ],
  },
  {
    id: "bookings",
    title: "Bookings",
    persona: "staff",
    route: "/staff/bookings",
    video: { caption: "Watch: creating a booking from scratch — customer, vehicle, service, bay and time — in under a minute." },
    roles: "Bookings permission",
    purpose: "See and move appointments by day, week, month or as a list.",
    steps: [
      "Switch between Day, Week, Month and List, and filter by status or technician. Week shows one column per day with how full it is. The list shows whether the customer has confirmed: 'Confirmed', 'Wants new time' or 'Awaiting reply'.",
      "Days the branch is closed are marked. The 'Now' line shows the current time on the day view.",
      "Create a booking with '+ New booking', or '+ Add' on a day in the week view.",
      "On a computer, drag a scheduled booking to another time or bay, or drag its right edge to make it longer or shorter. When you change the time you're asked to confirm. Leave 'Send the customer the new time' ticked to tell them. 'Undo' shows for a few seconds afterwards.",
      "If the branch is closed or every bay is busy at the new time, you get a warning and can still move the booking there. A bay that already has a booking then is refused.",
      "On a phone or tablet, tap the booking and use 'Change time' instead of dragging.",
    ],
    troubleshooting: [
      { problem: "Can't book a slot", fix: "Check the branch's opening hours (Settings → Booking) and any special day for that date. Customers booking online only see open days. Staff can still book or move a car outside hours by confirming the warning." },
      { problem: "A booking won't move", fix: "Only bookings that are still scheduled can be moved. Once work has started, make changes on the job card. If the bay is taken, pick another bay or no bay." },
      { problem: "Customer says they never got the confirmation", fix: "The confirmation goes when the booking is made, if 'Send confirmation to customer' was ticked. There is no button to send it again. Check the email address and phone number on the customer's record, ask them to check spam, or tell them the time yourself." },
    ],
  },
  {
    id: "booking-detail",
    title: "Inside a booking",
    persona: "staff",
    route: "/staff/bookings",
    capture: { clickSequence: ["text=List", "a[href*='/staff/bookings/']:not([href$='/new'])"] },
    roles: "Bookings permission · Invoices permission to refund",
    purpose: "One appointment: the customer and car, whether it's paid, who is doing it, and what to do next.",
    steps: [
      "Pick the bay and the technician. Both show on the day schedule.",
      "Press 'Start work (create job card)' when the car arrives. The technician, notes and service carry over. A service the customer already paid for online goes on the job at £0, so it isn't charged twice.",
      "Press 'Change time' to move the booking. Leave 'Tell the customer the new time' ticked to send it to them. They're asked to confirm again, because their earlier reply was for the old time.",
      "Press 'Edit service, car or notes' to change the service, length, car or notes. The customer isn't told about these changes. You can't change the service if it was paid online, is covered by a plan, came from an approved quote or is an inspection for a buyer. Add any extra work on the job card instead.",
      "Payment shows what was paid online or if a plan covers it. For an inspection for someone buying a car that isn't paid yet, press 'Copy link' to copy the payment link and send it to the buyer.",
      "Press 'Cancel booking' if they aren't coming, and leave 'Tell the customer it's cancelled' ticked to let them know. If they had paid online, a 'Refund due' notice appears with a link to the invoice, where you make the refund. The money doesn't go back by itself.",
      "Press 'Mark no-show' if the car never arrived. If you set a no-show fee and the customer saved a card when they booked, a 'Charge no-show fee' button with the amount appears. It takes the money from their card as soon as you confirm, and is never charged automatically.",
    ],
    notes: [
      "'Delete' removes a booking for good, and is refused while an online payment hasn't been refunded. Use 'Cancel booking' if you want to keep a record.",
      "Set the no-show fee in Settings → Payments & Quotes, under No-show protection. It needs card payments to be connected.",
    ],
    troubleshooting: [
      { problem: "Can't charge the no-show fee", fix: "The booking must be marked as a no-show and the customer must have saved a card when they booked. If their bank refuses the payment, the reason shows on the booking and you can try again. If it says we couldn't confirm the fee, check the payment in Stripe before you try again." },
      { problem: "No 'Change time' or 'Edit service, car or notes' button", fix: "The booking has started, finished or been cancelled. Once work has started, make changes on the job card." },
    ],
  },
  {
    id: "booking-new",
    title: "New booking",
    persona: "staff",
    route: "/staff/bookings/new",
    roles: "Bookings permission",
    purpose: "Book a customer in — existing or brand new — in one form.",
    steps: [
      "Search for the customer by name, registration, phone or email. If they're new, press 'Add a new customer'. A name and a phone number or email is enough.",
      "Pick the car, or press 'Add another car' and type the registration. DVLA fills in the details.",
      "Pick a free time, or type any date and time, and set how long it will take.",
      "Choose the service, add any notes, and pick a bay if you want one.",
      "Leave 'Send confirmation to customer (email + SMS)' ticked to tell the customer.",
      "Press 'Create booking'. If the branch is closed or every bay is busy then, you get a warning first. Press 'Create anyway' to squeeze the car in. You can't double-book one bay: pick another bay or no bay.",
    ],
    notes: [
      "If the customer's home branch is a different one, a note tells you. Carry on if that's what they want. The confirmation gives the address of the branch you're booking at.",
    ],
  },
  {
    id: "jobs",
    title: "Jobs — the workshop board",
    persona: "staff",
    route: "/staff/jobs",
    roles: "Bookings permission",
    purpose: "The workshop floor: every job that's in progress, done or invoiced.",
    steps: [
      "The three columns are 'In progress', 'Done, not invoiced' and 'Invoiced'. Each card shows the registration, the work, the customer, how long it has been there and its value. Finished jobs that nobody has invoiced turn amber after 5 days and red after 7.",
      "Search the board, or use the technician menu to see one person's jobs.",
      "Car already at the counter? Press '+ New job', find it by registration, name or phone (or add it), say what it's in for and press 'Start job'. It goes in the diary too.",
      "Open a job to add parts and labour, record work and mark it complete.",
      "Press 'Invoice' on a finished card to create a draft invoice and open it. Nothing is sent to the customer until you send it (needs the Invoices permission).",
    ],
    notes: [
      "The ⚡ flag means an electric or hybrid car with high-voltage systems. Only mechanics with the right training should work on it (see 'Badges & signs').",
    ],
  },
  {
    id: "job-detail",
    title: "Inside a job",
    persona: "staff",
    route: "/staff/jobs",
    capture: { clickToDetail: "a[href*='/staff/jobs/']:not([href$='/new'])" },
    roles: "Bookings permission · Invoices permission to invoice",
    purpose: "The working record of a visit: items, time, checks, quotes, the customer's agreement and the invoice.",
    steps: [
      "The bar at the top stays in view as you scroll: the registration, the customer, a button to call them, and the next step ('Mark complete', then the invoice).",
      "Record the mileage under 'Odometer this visit' while the car is in the bay. Service and tyre reminders are timed from it.",
      "Working on an electric or hybrid car? Check that 'High-voltage vehicle' says Yes. It's set for you when DVLA lists the car as electric or hybrid. You get a warning if the technician has no in-date level 2 training, or nobody at the branch does. It doesn't stop the job. Owners and admins update training on the Team page. Settings → Compliance shows everyone's.",
      "Use 'Clock in', 'Pause', 'Resume' and 'Clock out' to record time. You can be clocked on to one job at a time. On a job with two or more labour lines, choose the line you're starting on, and press 'Switch to this' when you move to another. Choose 'Something else on this job' for anything that isn't on the list.",
      "Under 'Items', add parts from your products, services from your price list, labour or anything else. The total updates as you go. People with the Revenue & margin permission also see the job's profit.",
      "'Suggest parts (AI)' lists parts for this work and car, using your own prices where you stock them. Nothing goes on the job until you press 'Add' on a part. Check that each part fits.",
      "Not sure how long a job takes? Describe the labour line and press 'Suggest' ('Estimate hours' on a quote). You see your garage's own time, worked out from at least three similar jobs your mechanics clocked, next to an AI estimate. Tap the one you want, or type your own hours. Your own time uses the same car where there are enough of those jobs, links to the latest ones, and warns you if you usually charge less than the work takes. Only completed jobs count. A job with several labour lines counts when the time was clocked on the line itself.",
      "Hands busy? Under 'Voice notes', press 'Start recording' and say what you found and fitted. Press 'Stop', correct the words if you need to, then press 'Turn into items'. Remove anything that's wrong before you add them. The items go on at £0.00, so set each price afterwards.",
      "Customer at the counter? Under 'Work authorisation', press 'Authorise work'. They read the items, the total and your terms, then sign on the screen. Add the items first.",
      "Found extra work? Make a quote on the job, with a video if it helps. When the customer approves it, the items go on the job and their agreement is kept as an authorisation.",
      "Run a health check or record tyre checks from the job. Health checks are switched on by AI Garage, so you may not see them yet.",
      "Keep paperwork with the job: 'Add PDF' under Documents stores inspection reports, authorisations and old invoices, up to 20 MB each. Only staff can open them, and they're removed if the job is deleted or the customer is erased. AI Garage switches this on, so you may not see it yet.",
      "Where AI summaries are on, press 'Summarise' next to a PDF for a short staff-only summary with page links. It is saved for the whole team; click its line to open or close it. You also get a warning if the PDF's registration doesn't match the job. Check it against the PDF before you act on it.",
      "Press 'Mark complete' when the work is done. Parts from your products come out of stock and the booking is completed. Leave the box ticked to tell the customer by email and text that the car is ready to collect and where, or untick it if they already know. You see on the job whether it was sent. The text comes out of your monthly texts.",
      "Then invoice it. 'Send invoice' creates the invoice and emails it to the customer straight away. To check it, or add a discount first, press 'Create invoice (draft)' under 'More actions', then send it from the invoice page.",
      "'More actions' also has 'Request Google review' for a completed job (needs the Reminders permission, and your Google review link in Settings → Business), and 'Reopen job' if you marked it complete too soon. Reopening puts the parts back in stock. A job that's been invoiced can't be reopened.",
    ],
    troubleshooting: [
      { problem: "Part not in the picker", fix: "It's not in Products yet. Add it there, or ask someone with the Products permission. It's then available on every job." },
      { problem: "'The connection dropped, so this may not have gone through'", fix: "Your signal dropped before we heard back. Check your signal, look at whether the change is there, then try again. Description and notes save by themselves and show 'Saved' when they have. Don't refresh or leave the page until you see it." },
      { problem: "'This page is out of date'", fix: "AI Garage was updated while the page was open. Finish or copy what you're typing first, then press Refresh. Anything you typed and haven't saved is lost." },
      { problem: "Voice notes won't record", fix: "Use Chrome, Edge or Safari and allow the microphone when asked. A phone may stop when you pause; press 'Add more' to carry on." },
    ],
  },
  {
    id: "customers",
    title: "Customers",
    persona: "staff",
    route: "/staff/customers",
    roles: "Customers permission",
    purpose: "Everyone on your books, at every branch, with the people who need something from you first.",
    steps: [
      "Search by name, registration, phone or email. On a computer, press / to jump to the search box.",
      "Pick one of the AI groups to narrow the list: Needs attention, MOT ≤ 30 days, Owes money, Plan members or Going quiet. The number beside each is how many customers are in it.",
      "Sort the list, or filter it by branch if you have more than one. A customer's branch here is their home branch.",
      "Each row shows the customer's cars, health score, next due date, last visit and what they owe.",
      "Click a row (not the name) for a quick preview: a summary, what to do next and their cars. Click the name, or 'Open full record', to open the customer.",
      "Use 'Add customer' to add one person, or 'Import CSV' to bring in a whole customer list. A customer needs a name and an email address or a phone number.",
    ],
    notes: [
      "The health score runs from 0 to 100. It goes up with recent and regular visits, a service plan and opened reminders. It goes down with overdue dates, long gaps, unpaid invoices, unanswered quotes and reminders nobody opens. Below 50 puts a customer in Needs attention.",
    ],
    troubleshooting: [
      { problem: "It says the phone number or email is already in use", fix: "The customer is probably already on your books, perhaps from another branch. Search for them first. If two people share a phone number, add an email address for the second one." },
    ],
  },
  {
    id: "customer-detail",
    title: "Customer detail",
    persona: "staff",
    route: "/staff/customers",
    roles: "Customers permission",
    capture: { clickToDetail: "a[href*='/staff/customers/']:has-text('Charlie Customer')" },
    purpose: "Everything about one customer on a single page.",
    steps: [
      "The top shows contact details, health score, lifetime value, visits and what they owe. With more than one branch, you can change their home branch here. Reminders and campaigns come from the home branch.",
      "'AI suggestions: what to do next' sums up the customer and offers up to three buttons, such as sending a reminder or inviting them to a plan. A reminder button sends straight away. A message button only opens the message box for you to check.",
      "Vehicles shows when each car's MOT, service and road tax are due. Use 'Add vehicle', 'Book in', 'History' or 'Edit', or send an MOT or service reminder. Those reminders go by email, SMS and WhatsApp, whichever you have details for.",
      "Activity lists the 25 latest things that happened: bookings, finished jobs, invoices, messages and feedback.",
      "Under Message customer, tick Email, SMS or WhatsApp and write your message. To have AI draft it, open the AI assist menu and choose 'Write it for me'. Nothing goes until you press Send. Reminder history below shows what was sent and whether it failed.",
      "'AI diagnostic' takes a symptom, such as 'grinding when braking', and suggests likely causes, how urgent it is and a rough cost. It's a starting point, not a diagnosis.",
      "Trade account sets up payment terms and a credit limit. See 'Trade & fleet accounts'.",
      "Membership shows the customer's service plans. Under 'Invite to a plan', choose a plan and press 'Send invite'. The customer gets a link to join and pay, which lasts 14 days. If they joined straight after a service and MOT, 'Start benefits now' skips the waiting time.",
      "Compliance holds the customer's marketing choices. Change the ticks and press 'Save consent', but only when the customer has told you. You can also export their data or erase their personal details here.",
    ],
    notes: [
      "'Edit' on a vehicle opens its own page. 'Refresh DVLA' updates its details and dates, and 'Check DVSA safety recalls' looks for an outstanding recall. The page also holds tyre checks, wheel services and estimated mileage.",
      "'Edit' at the top of the customer has 'Send reminders by', for a customer who wants MOT, service, road tax and booking reminders one way only. If that way can't be used, another is tried.",
      "Some parts need another permission: Reminders to send messages, Services catalogue to invite to a plan or start benefits, and Invoices to change a trade account.",
      "Only owners, admins and managers can delete a customer or a vehicle, from the three-dot menu. You can't undo it. Exporting data and 'Erase personal details' are for owners and admins, and 'Delete everything' is for owners.",
      "Previously advised work, past feedback and imported history show on this page only when there is some.",
    ],
    troubleshooting: [
      { problem: "I can't delete a customer", fix: "A customer with invoices can't be deleted, because invoices must be kept for tax. An owner or admin can use 'Erase personal details' under Compliance instead. It removes the name, email and phone and keeps the invoices." },
      { problem: "A reminder button is greyed out", fix: "The car has no MOT or service date, or the customer has no email address or phone number. Add what's missing with 'Edit'." },
      { problem: "A plan invite won't send", fix: "Finish setting up card payments with Stripe first. The customer pays for the plan through the link." },
    ],
  },
  {
    id: "customers-import",
    title: "Importing from your old system",
    persona: "staff",
    route: "/staff/customers/import",
    roles: "Customers permission",
    purpose: "Bring customers, vehicles, service history, reminder dates and past invoices in from a CSV file.",
    steps: [
      "Choose what you're importing. Start with Customers & vehicles, then do Service history, Reminder dates and Past invoices.",
      "Choose the CSV file and press 'Preview import'. Each file can be up to 2 MB and 5,000 rows, so split a bigger one.",
      "Check the column mapping. Files from TechMan, Garage Hive and Autowork Online are recognised, and other files are matched by their column names. 'Suggest mapping with AI' can fill in the rest. After any change, preview again.",
      "Read the preview: how many records will be added, and each row that will be skipped with the reason. Nothing is saved yet.",
      "Press 'Import now'. If it stops part-way, the message says whether anything was saved. After a reminder dates import that stops, you can run the same file again.",
    ],
    notes: [
      "The order matters. Service history, dates and invoices are matched to the customers and cars already in AI Garage.",
      "Imported history and past invoices are for reading only. They stay out of your jobs, revenue and reports. Reminder dates only fill gaps unless you tick the overwrite box.",
      "The import itself sends no messages. But if the branch is live and automatic reminders are on, customers whose dates are close can get a reminder the next morning. The page tells you whether the branch is live.",
    ],
    troubleshooting: [
      { problem: "Rows skipped with 'no vehicle with registration…'", fix: "Import Customers & vehicles first, then run the history or reminder dates file again. They are matched by registration." },
      { problem: "Dates rejected", fix: "Use dd/mm/yyyy or yyyy-mm-dd. If the file went through Excel, check it didn't switch the dates to US format." },
    ],
  },
  {
    id: "quotes",
    title: "Quotes",
    persona: "staff",
    route: "/staff/quotes",
    roles: "Quotes — responses permission",
    purpose: "Every quote at this branch, from draft to booked in.",
    steps: [
      "The boxes across the top count quotes by status: draft, pending, approved, declined, expired and cancelled. Press one to see only those. Pending also shows how many end within 3 days, and Approved how many aren't booked yet.",
      "Search, or show only one type. 'Extra work' marks a quote raised from a job.",
      "Under Expires you can see if the customer has looked at the quote and how many reminders they've had.",
      "Remind sends the customer the link again. Book job opens an approved quote so you can book the work in.",
      "Press + New quote to write one, or press a quote's title to open it.",
    ],
    notes: [
      "Writing a quote needs the Quotes — draft permission. Sending, reminding, revising and cancelling need Quotes — send. Mechanics can write a draft but not send it, unless you change their permissions.",
    ],
    troubleshooting: [
      { problem: "Customer didn't get the quote", fix: "Open the quote and press Send reminder. The link needs no login. Ask them to check spam, and check the email and phone on their record." },
      { problem: "Quote expired before they answered", fix: "Open it and press Revise and send again. How long quotes last is set in Settings → Payments & Quotes." },
    ],
  },
  {
    id: "quote-new",
    title: "Creating a quote",
    persona: "staff",
    route: "/staff/quotes/new",
    roles: "Quotes — draft permission",
    purpose: "Write a priced quote the customer can approve from their phone.",
    steps: [
      "Pick the customer, and the vehicle if there is one. For a walk-in, press Add a new customer first: every quote belongs to a customer.",
      "Optional: under AI assist, describe the problem and press Write a draft. It fills in a title, a message and a labour line with estimated hours, and lists likely causes. Check it and set the prices. Nothing is sent.",
      "Add the items: choose a product or type your own, then set the quantity and the price before VAT. On a labour line, Estimate hours suggests a time.",
      "Add a video if it helps the customer see the problem (one video, up to 80 MB). Photos can't be added here.",
      "Press Send to customer, or Save as draft to send it later. It goes by email and text, whichever the customer has on their record. They can approve or decline without signing in, and pay a deposit if you ask for one.",
    ],
    notes: [
      "VAT is added on top of the prices you type. Tick No VAT on a line that shouldn't have it. If your garage isn't VAT registered, no VAT is added and the box isn't shown.",
      "To change a saved draft, open it and press Edit draft. To change the customer, vehicle or video, cancel it and write a new one.",
    ],
  },
  {
    id: "quote-detail",
    title: "Inside a quote",
    persona: "staff",
    route: "/staff/quotes",
    roles: "Quotes — responses permission",
    capture: { clickToDetail: "a[href*='/staff/quotes/']:has-text('Front brake discs & pads')" },
    purpose: "Follow one quote up, change it, and book the work in.",
    steps: [
      "Timeline shows when the quote was sent, first viewed, answered and when it expires, plus any reminders, deposit and reason for declining.",
      "Send reminder gives the customer the same link again, by email, text or WhatsApp. Automatic reminders are set in Settings → Payments & Quotes.",
      "Edit draft changes a quote you haven't sent yet: its title, message, staff notes and items. The customer sees nothing until you send it.",
      "Revise and send again changes a pending or expired quote. Say what changed: the customer sees that note. The old link stops working, the time to answer starts again, and Versions keeps a list of the changes.",
      "Cancel quote stops the customer's link straight away.",
      "Once a quote is approved, press Book this work, choose the date, time and length, then Create booking. The approved items go onto the job when work starts.",
      "Download PDF gives you a copy to print or save.",
    ],
    notes: [
      "A customer can approve some items and leave others. The items table then shows which ones they approved.",
      "Book this work needs the Bookings permission and works once per quote. An Extra work quote doesn't have it, because its work carries on in the job it came from.",
    ],
    troubleshooting: [
      { problem: "There's no 'Revise and send again' button", fix: "Only pending and expired quotes can be revised, and you need both quote permissions, draft and send. For an approved, declined or cancelled quote, write a new one." },
    ],
  },
  {
    id: "invoices",
    title: "Invoices",
    persona: "staff",
    route: "/staff/invoices",
    roles: "Invoices permission · Accountant (view only)",
    purpose: "All your invoices, what is owed and what has been paid.",
    steps: [
      "Outstanding, Overdue and Received show the totals. Press one to see the invoices behind it.",
      "Filter by status, or search by customer or invoice number. A part-paid invoice shows what is still to pay.",
      "Press View to send an invoice, mark it paid or refund it. New invoices are made from a finished job.",
      "Run month end makes one draft invoice for each trade account on monthly billing, for its finished jobs at this branch. Choose the month and press Raise monthly invoices. Nothing is sent to customers until you open each invoice and send it.",
    ],
    notes: ["Owners, admins and accountants see every branch and can pick one. Everyone else sees their own branch."],
  },
  {
    id: "invoice-detail",
    title: "Inside an invoice",
    persona: "staff",
    route: "/staff/invoices",
    roles: "Invoices permission · Accountant (view only)",
    capture: { clickToDetail: "tr:has-text('INV-DEMO-001') a[href*='/staff/invoices/']" },
    purpose: "Send one invoice, mark it paid or give a refund.",
    steps: [
      "The items, any service plan credit or discount, the VAT and anything already paid are listed, with what is still to pay.",
      "Send to customer emails the invoice, with a link to pay by card if online payments are set up. Send again repeats it.",
      "Mark as paid records money you took yourself, such as cash or a bank transfer. It marks everything still owed as paid and can't be undone here.",
      "Refund gives back all or part of a paid invoice and adds a credit note. If the customer paid the invoice online, the money goes back to their card by itself and can take 5 to 10 working days.",
      "Print / Save PDF gives you a copy. Delete removes an unpaid invoice and puts the job back to complete.",
    ],
    notes: [
      "If the invoice wasn't paid online, a refund is only recorded. You must give the customer the money back yourself, the same way they paid.",
      "On Pro and above, overdue invoices are chased by email at 1, 7 and 14 days overdue. That is three reminders at most, spaced out even for old debt.",
      "To record part of a payment from a trade account, use Record payment on the customer's page.",
    ],
    troubleshooting: [
      { problem: "Customer paid but it shows unpaid", fix: "Card payments made online mark themselves within moments. For a bank transfer or cash, press Mark as paid." },
      { problem: "An overdue invoice isn't being chased", fix: "Check the usual reasons. The garage is on Starter (automatic chasing needs Pro). The customer has no email address. All three reminders have already gone. The invoice was already overdue when the branch went live (older debt is collected by hand unless the owner opted in on the Go-live screen). It's a sample invoice. Or Overdue invoice reminders is switched off for this branch in Automations. The next reminder may also just be waiting for its gap: 6 days after the first, 7 after the second." },
    ],
  },
  {
    id: "revenue",
    title: "Revenue",
    persona: "staff",
    route: "/staff/revenue",
    roles: "Revenue & margin permission (managers have it by default) · Accountant",
    purpose: "Money received and money still to come.",
    steps: [
      "The boxes show what you received this month and this year, what is outstanding, what is overdue, and your average invoice. Press Outstanding or Overdue to see the invoices.",
      "Refunds come off in the month you give them, so earlier months don't change.",
      "The chart shows money received in each of the last 6 months.",
      "Recent invoices lists the last ten.",
    ],
    notes: ["Owners, admins and accountants see all branches together and can pick one. Everyone else sees their own branch."],
  },
  {
    id: "reports",
    title: "Reports",
    persona: "staff",
    route: "/staff/reports",
    roles: "Reports permission (managers have it by default) · Accountant",
    purpose: "Unpaid invoices, profit, VAT and how busy the workshop was.",
    steps: [
      "Unpaid invoices shows what is still owed today, split into not due, 1–30, 31–60 and 60+ days late. Part-payments are taken off.",
      "Pick the period for the rest of the page: this month, last month, this quarter or year to date.",
      "Profitability shows gross profit, labour earned per hour, parts margin and average invoice, for jobs whose invoice was paid in the period. The table splits it by service type.",
      "VAT summary shows sales before VAT, the VAT collected and the total.",
      "How busy the workshop was compares hours sold, hours worked and opening hours. Time against estimate does the same for each technician.",
      "Customer ratings shows the average score, how many customers replied and how many were unhappy. It only appears once customers have been asked.",
    ],
    notes: ["Owners, admins and accountants see all branches together and can pick one. Everyone else sees their own branch."],
  },
  {
    id: "finance",
    title: "Finance applications",
    persona: "staff",
    route: "/staff/finance",
    roles: "Invoices permission · Accountant",
    purpose: "See which customers asked to spread the cost with Bumper, and what happened.",
    steps: [
      "Each row shows the quote or invoice, the customer, the amount and how the application is going.",
      "The boxes show the total paid by finance and how many applications are still in progress.",
      "When finance is approved, the provider pays the garage in full and the customer pays the provider back in instalments.",
    ],
    notes: [
      "Customers only see Spread the cost once it is switched on in Settings → Payments & Quotes, under Customer finance, and the amount is at or above the smallest one you set. You need your own Bumper partner account.",
      "On an invoice, the customer also needs an email address and a phone number on their record.",
    ],
  },
  {
    id: "services",
    title: "Services",
    persona: "staff",
    route: "/staff/services",
    roles: "Services catalogue permission (managers have it by default)",
    purpose: "The work you offer at this branch, with prices and times.",
    steps: [
      "Services are grouped by category (MOT, servicing, brakes, tyres…).",
      "Press + Add service, or Edit on one, to set its price, length, VAT and description.",
      "The length sets how long the booking takes up in the calendar. The price is used for bookings.",
      "The menu on each service has Deactivate, which stops offering it but keeps it for later, and Delete. Past bookings aren't changed.",
    ],
    notes: ["If your garage is VAT registered, choose the VAT treatment for each service. MOT test fees are outside the scope of VAT, so none is added."],
  },
  {
    id: "products",
    title: "Products",
    persona: "staff",
    route: "/staff/products",
    roles: "Products permission",
    purpose: "Your parts, with prices, stock and when to reorder.",
    steps: [
      "Search, pick a category, or press Low stock to see only parts at or below their reorder level.",
      "Change the SKU, cost, price, stock and reorder level in the list. Each change saves when you leave the box, and the row says Saved.",
      "Add product adds a new part. Every branch starts with a list of common parts at typical prices, so check them against your own.",
      "Order searches for the part at Euro Car Parts, GSF Car Parts, Halfords Trade or CarParts4Less in a new tab. It doesn't place an order.",
      "To restock, raise a purchase order. Receiving it adds the parts to stock.",
    ],
    notes: [
      "Fill in the cost price. It goes onto the job with the part, so profit can be worked out.",
      "Settings → Payments & Quotes → Parts pricing sets how cost becomes the selling price for parts suggested by AI on a job. You can use a different multiplier for cheap and expensive parts. Set a target margin there too, and a suggested part that earns less is marked with a warning. It doesn't change the prices on this page.",
    ],
  },
  {
    id: "suppliers",
    title: "Suppliers",
    persona: "staff",
    route: "/staff/suppliers",
    roles: "Products permission",
    purpose: "The address book behind purchase orders, and how orders reach each supplier.",
    steps: [
      "Press Add supplier to keep each one's contact details and notes in one place. Change them in the list and they save when you leave the box.",
      "Suppliers feed the purchase-order form — pick one instead of retyping details.",
      "The Ordering badge shows how orders reach that supplier: Order email, Punch-out, Email + link, Off, or Not set up. Click it to set it up.",
      "Order email is where the parts desk receives the order. Leave it blank to use the supplier's contact email.",
      "Catalogue link is the supplier's own search page. {reg} and {query} are filled in with the vehicle and the part you're looking for.",
      "Trade account number is printed on the order, so the supplier can price it against your account.",
    ],
    notes: [
      "Ordering is per branch: each branch sets up its own suppliers and its own trade accounts.",
      "Any credentials you enter are encrypted and never shown again. You can replace them, but not read them back.",
    ],
    troubleshooting: [
      {
        problem: "The Ordering badge says \"Incomplete\".",
        fix: "The supplier is switched on but has neither an order email nor a catalogue link. Add one of the two and save.",
      },
      {
        problem: "Saving the catalogue link is rejected.",
        fix: "It must be a full web address starting http:// or https://. Copy it from your browser's address bar on the supplier's search page.",
      },
    ],
  },
  {
    id: "purchase-orders",
    title: "Purchase orders",
    persona: "staff",
    route: "/staff/purchase-orders",
    roles: "Products permission",
    purpose: "Order parts from suppliers, send the order, and receive them into stock.",
    steps: [
      "Press New purchase order, choose the supplier, add the parts and quantities, then Create order.",
      "Low on stock lists the parts at or below their reorder level that aren't on an order yet, grouped by supplier. The Order button beside a supplier fills in an order for you. Check the amounts, then press Create order.",
      "To order parts for one job, open the job and use Order parts for this job. When you receive that order, the price you paid goes onto the job, so its profit uses the real cost.",
      "Send to supplier appears once that supplier has ordering set up. With an order email the order is sent for you and is marked as ordered.",
      "If the supplier only has a catalogue link, you get an Open supplier basket link instead. Nothing has been sent, so finish the order on their site and then use Mark ordered.",
      "Import confirmation: paste the supplier's confirmation email or printout. The app reads their order reference and updates the costs to the prices they confirmed.",
      "Press Receive into stock when the parts arrive. It receives the whole order at once and adds every part to stock.",
    ],
    notes: [
      "You can't receive part of an order, and a received order can't be undone or deleted. If only some parts turned up, wait for the rest before you receive it. Until then, an owner or admin can add the parts you have under Products, and take them off again before you receive the order so they aren't counted twice.",
      "Only parts chosen from your product list are added to stock. A line marked 'no stock link' isn't.",
      "The order email names the branch that placed it, your trade account number and your order reference, so the parts desk can price and match it.",
      "Suggested amounts bring a part up to twice its reorder level. A supplier is filled in when the name on the product matches one of your saved suppliers.",
      "A line left at £0 doesn't change the job's cost.",
      "Importing a confirmation only changes the costs it can match with confidence. Anything it can't place is counted so you can check it by hand.",
    ],
    troubleshooting: [
      {
        problem: "There's no \"Send to supplier\" button.",
        fix: "The order has no supplier, it isn't a draft any more, or that supplier has no ordering set up. Check the Ordering badge on the Suppliers page.",
      },
      {
        problem: "The order was sent but still shows as a draft.",
        fix: "Rare, and it means the send succeeded but the status didn't save. Don't send it again. Use Mark ordered.",
      },
      {
        problem: "\"Couldn't read an order reference or any part lines from that text.\"",
        fix: "Paste the part of the confirmation that lists the parts, one per line, with quantity and price. Headed totals like Subtotal/VAT are ignored on purpose.",
      },
      {
        problem: "The import matched fewer lines than the confirmation shows.",
        fix: "It matches on SKU first, then on the description. Lines it can't place are counted separately. Costs can't be changed on a saved order, so check those prices against the supplier's invoice.",
      },
    ],
  },
  {
    id: "plans",
    title: "Service plans",
    persona: "staff",
    route: "/staff/plans",
    roles: "Services catalogue permission (managers have it by default)",
    purpose: "Plans customers pay for each month or year, such as an MOT and a service.",
    steps: [
      "Press Add plan and give it a name, a monthly price, a yearly price or both, and an optional member discount.",
      "Add the services included each time the customer pays, and how many of each.",
      "Each plan shows how many people are on it.",
      "Edit changes the name, description, discount and included services. The price can't change once a plan exists: for a new price, create a new plan and deactivate the old one.",
      "Deactivate stops new people joining. Those already on the plan keep it. A plan with subscribers can't be deleted.",
      "To offer a plan to someone, open their customer page and use Invite to a plan. It sends the link by email or SMS.",
    ],
    notes: [
      "Customers can't join until online payments are set up in Settings → Payments & Quotes. The money goes to your own Stripe account.",
      "An included service is free only once the customer has paid in enough to cover it, and from 12 months after joining. If they joined straight after a full service and MOT, press Start benefits now on their customer page.",
      "The app emails customers before a plan renews, showing the date and the price: 5 to 10 days before every yearly renewal and every sixth monthly payment. Yearly plans also get one 25 to 30 days before.",
      "After a yearly renewal, the customer is emailed that they have 14 days to change their mind. They are also emailed when a plan is cancelled.",
      "Customers cancel under Plans in their own account. The plan stops at once, and they get back what they paid, less the normal price of any included services they used. The refund goes to their card from your Stripe account. Staff can't cancel a plan for them in the app.",
      "If you have several branches, a plan includes services from the branch where it was made. You can edit it from any branch.",
    ],
  },
  {
    id: "reminders",
    title: "Reminders",
    persona: "staff",
    route: "/staff/reminders",
    roles: "Reminders permission",
    purpose: "Send MOT and service reminders by hand, one car at a time.",
    steps: [
      "'Ready to send' lists cars with an MOT or service that is overdue or due in the next 60 days, longest overdue first. Cars already booked in for the work are marked Booked and go last.",
      "Choose a car, then choose Email, SMS or WhatsApp. You only see the ways you have contact details for.",
      "Write the message yourself, or pick a tone (Friendly, Direct or Warm) and choose 'Draft reminder for me' from the AI assist menu. A booking link is added for you.",
      "Press 'Send now', or 'Skip' to go to the next car.",
      "The history lists what was sent and whether each message went out. Open one to read it.",
    ],
    notes: [
      "On Pro and above, MOT, service and road tax reminders also go out by themselves. Set them up in Automations. This page is for sending one by hand, and it doesn't cover road tax.",
    ],
  },
  {
    id: "automations",
    title: "Automations",
    persona: "staff",
    route: "/staff/automations",
    roles: "Automations permission to see · Owner or Admin to change",
    purpose: "The messages and checks that run by themselves, set for each branch.",
    steps: [
      "Each card shows when it runs next and when it last ran. Owners and admins can turn it on or off with the switch.",
      "Under Customer communications: MOT, service and road tax reminders, booking confirmations, overdue invoice reminders, feedback and reviews, and deferred work follow-ups.",
      "Under Reports for staff: the weekly staff digest, emailed to owners and admins, and Tyre-care recommendations where that is switched on. These never message a customer.",
      "Press 'Configure' to change the day, the time, how many days ahead to remind people, and whether to use email, SMS or WhatsApp. Not every card has every choice.",
      "'Run now' runs a card straight away. For a customer card, everyone at this branch who is due a message gets a real one, so you're asked first.",
    ],
    notes: [
      "On Starter, booking confirmations, the weekly digest and Tyre-care recommendations run. The rest are marked 'Needs Pro', and so is changing times and channels. When you upgrade, they start with the on/off choices you had before.",
      "Until a branch goes live, its customer messages wait, even if they are switched on.",
      "Automatic deferred work follow-ups are being introduced gradually, so they may not be sending for your garage yet. Ask support if you're not sure.",
      "Overdue invoice reminders always go 1, 7 and 14 days after the due date. See 'How often customers hear from you' for the timing and limits of every message.",
    ],
  },
  {
    id: "campaigns",
    title: "Campaigns",
    persona: "staff",
    route: "/staff/campaigns",
    roles: "Campaigns permission",
    purpose: "Send news and offers to this branch's customers who have agreed to marketing.",
    steps: [
      "Tick Email, SMS or WhatsApp. The page shows how many customers will get it each way.",
      "Write the message. For email, add a subject. WhatsApp uses the same words as the email. 'Write it for me' in the AI assist menu drafts it from a short description, such as '15% off MOTs this month'.",
      "Press 'Send campaign'. You're asked to confirm, because you can't stop it or take it back.",
      "The result shows how many went out, how many failed, and who was skipped and why.",
      "Performance overview and Campaign history show how many messages were sent, delivered, opened and clicked. Open a campaign to read it and see who it didn't reach. Delivered, opened and clicked are for emails only.",
    ],
    notes: [
      "Campaigns need Pro or above.",
      "A campaign goes to customers whose home branch is the branch you're working in. To reach another branch, switch to it and send again. Each customer has one home branch, so nobody gets it twice.",
      "The branch's name and address, a booking link and an unsubscribe link are added for you.",
    ],
    troubleshooting: [
      { problem: "Fewer customers than you expected", fix: "Only customers who have agreed to marketing that way are counted, and they need an email address or phone number. SMS consent covers WhatsApp too. Staff can record a customer's choice under Compliance on their page, once the customer has told them." },
    ],
  },
  {
    id: "win-back",
    title: "Win-back",
    persona: "staff",
    route: "/staff/win-back",
    roles: "Campaigns permission",
    purpose: "Customers whose car had its MOT somewhere else, so you can invite them back.",
    steps: [
      "Each night, AI Garage checks the official MOT records. A car appears here when it has a new MOT test and you had no booking or job for it within 7 days of the test.",
      "Each row shows the date of the test, the new expiry date and whether the customer has agreed to marketing.",
      "Press 'Draft message' to write to them. 'Write it for me' in the AI assist menu drafts the email and the text. Choose Email, SMS or WhatsApp and press Send. A booking link and an unsubscribe link are added.",
      "Sending takes the car off the list. Press 'Dismiss' to take it off without sending anything.",
    ],
    notes: [
      "This is marketing, so you can only message customers who have agreed to it. For the others, 'Draft message' is greyed out.",
      "A test from before the car was added to AI Garage doesn't count, so importing your old customers won't fill this list.",
    ],
  },
  {
    id: "fleet",
    title: "Fleet",
    persona: "staff",
    route: "/staff/fleet",
    capture: { clickToDetail: "a[href*='/staff/fleet/']" },
    roles: "Fleet permission",
    purpose: "Group the drivers and vehicles of a business customer in one place.",
    steps: [
      "Press 'New fleet company' and add the company's name and main contact. A fleet belongs to the branch you're working in.",
      "Open the fleet and use 'Add customer' under Drivers / contacts to link people already in your customer list. Their cars come with them.",
      "Fleet vehicles shows each car with its driver, MOT expiry and service due date.",
      "'Edit' changes the company's details and notes. Removing a driver or deleting the fleet only breaks the link. The customers keep their records.",
    ],
    notes: [
      "A customer can be in one fleet at a time.",
      "This page doesn't show bookings or invoices, and it doesn't bill the company. For payment terms and one monthly invoice, turn on a trade account on the customer's page. See 'Trade & fleet accounts'.",
    ],
  },
  {
    id: "courtesy-cars",
    title: "Courtesy cars",
    persona: "staff",
    route: "/staff/courtesy-cars",
    capture: { waitFor: "text=· Today" },
    roles: "Bookings permission",
    purpose: "The cars you lend to customers: who has which one, when it's due back, and proof of its condition.",
    steps: [
      "The loan diary shows each car as a row, from two days ago to four days ahead. Amber means on loan, red means overdue and green means returned. Press a registration to see that car's photos, signatures and damage from recent loans.",
      "Press 'Add or edit cars' to add a car by registration, or to take one off the fleet with 'Deactivate'. You can't deactivate a car that's out on loan.",
      "Press 'New loan' to lend a car. Step 1, Who: pick the car and the customer, link their open job if you like, set when it's due back and add their DVLA licence share code. The customer gets the code from gov.uk/view-driving-licence.",
      "Step 2, Condition: set the fuel level and mileage, tap the car diagram where there's already damage, and add up to 6 photos.",
      "Step 3, Agreement: the customer reads the agreement, types their full name and signs with a finger or stylus. Press 'Complete check-out'.",
      "'Out now' lists every car on loan. Press 'Change return date' if the customer needs it for longer.",
      "Press 'Return car' when it comes back. Record the fuel, mileage and photos, and mark any new damage. Damage from check-out is already on the diagram, dimmed, so you can see what's new. Press 'Complete return'.",
    ],
    notes: [
      "AI Garage stores the licence share code but doesn't check it. Use it on GOV.UK to check the licence yourself before you hand over the keys.",
      "The dashboard tile counts the cars that are out and how many are late back.",
    ],
    troubleshooting: [
      { problem: "'The car is checked out' but the photos or signature didn't upload", fix: "The loan is saved. Check your signal and press 'Send again' before you close the window. If you close it, the photos or signature that didn't upload are lost." },
    ],
  },
  {
    id: "bays",
    title: "Bays",
    persona: "staff",
    route: "/staff/bays",
    roles: "Bays permission (managers have it unless you change it)",
    purpose: "The bays your diary books cars into.",
    steps: [
      "Add a bay with a name (such as 'MOT bay' or 'Ramp 2') and, if you like, a description. Press 'Edit' to rename it.",
      "Each bay is a row on the day schedule. You can put a booking in a bay when you make it or later.",
      "Press 'Remove' to delete a bay. Its bookings stay in the diary without a bay.",
    ],
  },
  {
    id: "receptionist",
    title: "AI receptionist",
    persona: "staff",
    route: "/staff/receptionist",
    roles: "Bookings permission to see · Owner or Admin to change",
    purpose: "Texts back callers you missed, answers questions about services and prices, and books them in.",
    steps: [
      "Contact support to get a receptionist number for your branch. You can't add the number yourself.",
      "Fill in 'Forward calls to' with your own phone and choose how long it rings. Then tick 'Receptionist enabled' and press Save.",
      "Give customers the new number, or forward your existing line to it. Calls ring your phone first. If nobody answers, the caller gets a text.",
      "It uses your price list and opening hours, and only offers times that are really free. Its bookings go in the calendar like any other.",
      "Read each conversation here. Booked means it made a booking. Needs human means it has passed the customer to you, and you get a notification.",
    ],
    notes: [
      "The receptionist needs the Growth plan, which includes 100 conversations a month. After that, new conversations go straight to your staff. You can buy more under Billing.",
      "It passes on complaints, discounts, questions about faults and changes to existing bookings.",
    ],
  },
  {
    id: "notifications",
    title: "Notifications",
    persona: "staff",
    route: "/staff/notifications",
    purpose: "The bell, and the full list behind it.",
    steps: [
      "The bell (top right) shows how many notifications are unread at the branch you're working in. They cover things like new, moved and cancelled bookings, answers and questions about quotes, refunds you owe and low feedback scores.",
      "Press one to open what it's about. 'View all' opens this page, with the latest 100.",
      "Press the tick to mark one as read, or 'Mark all as read' to clear them all.",
    ],
    notes: [
      "The branch shares its notifications. When one person marks one as read, it is read for everyone there.",
      "You can't turn off single types of notification. The only choice is the weekly summary email, in your account under Notifications.",
    ],
  },
  {
    id: "support",
    title: "Support widget",
    persona: "staff",
    route: "/staff",
    capture: { waitFor: "h1" },
    stepper: [
      { caption: "The Support button is next to the bell on every staff page." },
      { caption: "Ask Val anything. It answers from this manual and your garage's own settings." },
      { caption: "Still stuck? Raise a ticket. It sends the page, your branch, your role and, if you like, a picture of the page." },
    ],
    video: { caption: "Watch: asking Val a question, then raising a ticket (30 seconds)." },
    purpose: "Help without leaving the page: Val, the AI helper that knows the app, and tickets to the AI Garage team.",
    steps: [
      "Open Support (the life-ring, top right) and ask in your own words. Val, the AI helper, answers from this manual and your garage's settings, and only shows what your role can see.",
      "If you own the account, you can also ask Val to change a setting, where AI Garage has switched this on. It shows a card with the change, and nothing happens until you press Apply.",
      "To reach a person, raise a ticket: choose what it's about, say what's going on, and press 'Send to AI Garage'. Untick 'Send a picture of this page' if you'd rather not include one.",
      "'Tickets' at the top of the panel lists your garage's tickets. Replies come there and by email, and the button shows a red badge when there's a new one.",
    ],
  },
  {
    id: "settings",
    title: "Settings",
    persona: "staff",
    route: "/staff/settings",
    roles: "Owner · Admin (others can look)",
    purpose: "Your garage's details, opening hours, branches, payments and connections.",
    steps: [
      "Business: your name, phone number, colour, logo, Google review link and privacy policy link. The owner can also open 'Edit AI setup' here.",
      "Website: the one-page website for your garage. It has its own section in this manual.",
      "Booking: opening hours for each day, special and holiday hours for one date, and the booking form for your own website. Inspections for people buying a car are set up here too, once AI Garage has switched them on.",
      "Payments & Quotes: card payments, VAT, prices, deposits and quotes. The links at the top jump to each card. The next section explains them all.",
      "Integrations: connect Xero, QuickBooks or Sage (Pro or Growth plan), download a sales file for your accountant, and check the Making Tax Digital card.",
      "Compliance: your SERMI accreditation for this branch, your team's electric vehicle training, and downloads of your customers, vehicles and invoices.",
      "Branches: add a branch, choose the main one, and press Edit to set a branch's name, address and 'Email for customers' replies'. Where AI Garage has switched it on, the owner can press Guided setup on a new branch that isn't live yet.",
      "Security & Legal: your own passkeys, team roles, and the Data Processing Agreement.",
    ],
    notes: [
      "Set 'Email for customers' replies' for every branch. When a customer replies to an email from that branch, the reply goes there. If it's empty, nobody gets the reply, and the email asks the customer to contact you another way.",
      "Opening hours, special hours, invoice numbers, MOT arrangement and SERMI belong to the branch you're working in. To set up another one, choose it from the branch menu first.",
      "How long a trade customer has to pay, and their credit limit, aren't in Settings. You set them on that customer's page.",
    ],
    troubleshooting: [
      { problem: "Changed the opening hours, but some bookings are now outside them", fix: "New hours only change which times can be booked from now on. Bookings you already have keep their time, so move them yourself if you need to." },
      { problem: "Can't close on a day because of bookings", fix: "Special hours are refused if a booking that day would fall outside them. The message lists the times. Move or cancel those bookings, then add the special hours again." },
      { problem: "Taking card payments says 'not yet'", fix: "Stripe still needs something from you. In Payments & Quotes, press Continue Stripe setup and finish the steps, then press Refresh status." },
    ],
  },
  {
    id: "payment-settings",
    title: "Payments & Quotes settings",
    persona: "staff",
    route: "/staff/settings?tab=payments",
    roles: "Owner · Admin (VAT: owner only)",
    purpose: "How you get paid, what you charge, and how quotes behave.",
    steps: [
      "Card payments: connect Stripe so customers can pay by card. The money goes to your bank account through Stripe.",
      "VAT & invoice numbering: whether you're VAT registered, your VAT number and your business structure, for the whole garage. For this branch, the letters at the start of its invoice numbers, such as SMI-INV-0042, and whether MOTs are tested here or sent to another test centre. Only the account owner can save this card.",
      "Labour rates: the charge-out rate is what customers pay per hour. The cost rate is what an hour costs you, and is used to work out profit.",
      "Parts pricing: how the cost of a suggested part becomes its selling price, in bands. Set a target margin to flag suggested parts that sell below it.",
      "Work authorisation: the terms a customer agrees to, and how far a job can go over the agreed total before staff are told to ask again.",
      "Quote deposit, Quote validity and Quote reminders: the deposit to take when a quote is approved online and the smallest quote it applies to, how many days a quote stays open, and when customers are reminded.",
      "No-show protection: set a fee, and customers who book without paying are asked to save a card. If they don't turn up, you can charge the fee from the booking. It never happens by itself. Set it to 0 to turn it off.",
      "Customer finance (Bumper): adds 'Spread the cost' to quotes and invoices above an amount you choose. You need your own Bumper partner account, and its API key and secret.",
    ],
    notes: [
      "Quote deposits and no-show protection need Stripe connected first.",
      "New letters for invoice numbers only affect new documents. Existing numbers never change.",
    ],
  },
  {
    id: "billing",
    title: "Your AI Garage subscription",
    persona: "staff",
    route: "/staff/settings/billing",
    capture: { waitFor: "text=AI this month" },
    roles: "Owner",
    purpose: "Your garage's own plan with AI Garage: what it costs, what it includes and how much AI you've used.",
    steps: [
      "Starter is free. It has a 2% platform fee on customers' payments, 1 branch and about 50 AI uses a month.",
      "Pro is £49 a month or £490 a year. It has a 1% fee, up to 3 branches and about 2,500 AI uses a month, and adds accounting sync, campaigns, automatic reminders, invoice chasing and review requests.",
      "Growth is £149 a month or £1,490 a year. It has no platform fee, 7 branches and about 7,500 AI uses a month, and adds the AI receptionist with 100 conversations a month. Each branch after the seventh is £25 a month. You see the price and confirm before it's added.",
      "To start a plan, press 'Pay monthly' or 'Pay yearly'. After that, press 'Manage billing' to change plan, update your card, cancel or see AI Garage's invoices to you.",
      "'AI this month' shows how much AI your garage has used. When it runs out, the AI tools pause until the 1st and everything else carries on.",
      "Buy more AI under 'AI this month': 1,000 uses for £5 or, on Growth, 25 receptionist conversations for £25. It's a one-off payment, your monthly allowance is used first, and what you buy doesn't expire.",
    ],
    notes: [
      "New garages start on Starter, with no trial. If AI Garage gives you a free trial of Pro or Growth, you see a reminder in its last 7 days. When it ends, your account goes to Starter features and the 2% fee. Nothing is charged and nothing is deleted. If you pick a plan before the trial ends, you usually keep the days you have left.",
      "If a payment fails, a banner gives you a date to update your card by, and your plan keeps working until then. After that you drop to Starter features and the 2% fee until you pay.",
      "Jobs, bookings, invoices and customers' payments keep working whatever happens to your plan. You keep every branch you have, but can't add another above your plan's limit. Automatic reminders keep their settings and start again once you're back on Pro or Growth.",
    ],
    troubleshooting: [
      { problem: "Can't add another branch", fix: "Your plan's limit is reached: 1 on Starter, 3 on Pro. Move to a higher plan here first." },
    ],
  },
  {
    id: "staff-members",
    title: "Team & roles",
    persona: "staff",
    route: "/staff/staff-members",
    roles: "Owner · Admin",
    purpose: "Invite your team, choose what each person can see and do, and help them back in when they're locked out.",
    steps: [
      "Press 'Invite team member' and enter their email. Choose a branch and a role, such as mechanic or receptionist. If you have more than one branch, you can choose 'All branches' to make them an admin or an accountant.",
      "The role ticks the usual permissions for that job. Change any of them before you send the invite. The link goes to their email only, and inviting them again sends a fresh one.",
      "To change someone later, press Edit beside their branch. You can change their role, permissions, MOT tester and QC reviewer labels, and electric vehicle training level.",
      "To let someone work at another branch, open the menu on their card and press 'Add a branch'. They can have a different role there.",
      "To take someone off a branch, open the menu beside that branch and press 'Remove from', followed by its name.",
      "To help someone sign in, open the menu on their card. 'Reset login' makes a sign-in link to share with them, which works once and runs out in 1 hour. 'Set password' lets you choose a new password for them. 'Reset two-step sign-in' removes their passkeys, for example after a lost phone.",
    ],
    notes: [
      "An accountant sees dashboards, revenue, invoices, finance and reports for every branch, and none of the workshop pages.",
      "Only owners and admins can manage the team, change the garage's settings, open the audit log, or delete and export customers' personal data. You can't give those permissions to anyone else.",
      "A person needs electric vehicle training at level 2 or above, in date, to work on high-voltage systems. That is IMI TechSafe training, which is separate from SERMI.",
    ],
    troubleshooting: [
      { problem: "Someone can't see a page", fix: "Press Edit beside their branch and check their permissions. Pages they can't use aren't in their menu." },
      { problem: "'They haven't accepted their invite yet'", fix: "You can't reset an account until the person has opened their invite. Invite them again with the same email to send a fresh link." },
      { problem: "Can't reset someone's sign-in", fix: "An admin can't change an owner's account. An account that is also used at another garage can't be changed from yours either. They can press 'Forgot password?' on the sign-in page." },
    ],
  },
  {
    id: "team-roles",
    title: "Team roles",
    persona: "staff",
    route: "/staff/settings/team-roles",
    roles: "Owner · Admin",
    purpose: "Sets of permissions for each kind of job, so a new starter gets the right access in one go.",
    steps: [
      "Go to Settings → Security & Legal → 'Manage roles'.",
      "The ready-made roles can't be changed. Press Copy on one to make your own version, or press '+ New role' to start from nothing.",
      "Name the role, tick what it can do and save it.",
      "On the Team page, choose it under Template when you invite someone, or under 'Apply template' when you edit them.",
    ],
    notes: [
      "Changing a role doesn't change the people who already have it. They keep the access they had. To pass on the change, press Edit beside each person's branch on the Team page, choose the role again under 'Apply template', and save.",
      "Deleting a role doesn't take access away either. People who have it keep what they can do now.",
    ],
  },
  {
    id: "health-checks",
    title: "Vehicle health checks",
    persona: "staff",
    route: "",
    noShot: true,
    purpose: "A 33-point check on a phone or tablet that the customer can approve item by item.",
    prose: [
      "AI Garage switches health checks on, so you may not see them yet.",
      "Open a job and press 'Start check' under 'Vehicle health check'. Mark each item OK, Advise or Urgent. For Advise and Urgent you can add a note and up to 4 photos. Press 'Everything else OK' to mark the rest, then 'Complete check'. Use 'Add a finding outside the checklist' for anything that isn't listed.",
      "Your work saves as you go. The bar at the top says 'Saving…' or 'Saved'. If the signal drops, the bar says so in red. What you typed stays on the page: press 'Save the text again' when you're back in range. A mark that didn't save goes back to how it was, so tap it again. A photo that didn't upload has to be added again. Don't close the page until the bar says 'Saved'.",
      "When the check is complete, write what the customer will read for each finding, or press 'Write with AI' to turn your notes into plain wording with a suggested repair and price. You can change every word. Then press 'Quote the red & amber items' to choose the findings, check the short line that says what work each one needs, set each price and create a draft quote. The short line is what goes on the job and the invoice. The customer still sees your full wording on the report and the quote.",
      "Press 'Send report'. It goes by email and text, and by WhatsApp too if you tick it. The customer sees the photos, how urgent each finding is and any prices, and approves or declines each priced item from their phone. Approved work goes straight on the job. Once it's sent, the check can't be changed.",
      "Anything they decline or don't answer goes to Deferred work and shows as previously advised on the car's next job.",
    ],
    roles: "Bookings permission to do a check · Quotes — draft to price it · Quotes — send to send it",
    troubleshooting: [
      { problem: "No health check on the job", fix: "AI Garage hasn't switched it on yet. Ask us through Support." },
      { problem: "Customer didn't get the report", fix: "Check their email and phone number, then open the check and press 'Resend report'. The customer gets a new link that needs no login, and the old link stops working." },
    ],
  },
  {
    id: "pre-purchase-inspections",
    title: "Inspections for people buying a car",
    persona: "staff",
    route: "",
    noShot: true,
    purpose: "Check a car for a customer before they buy it, and send them a report they can use to negotiate.",
    prose: [
      "This uses the health check, which AI Garage switches on, so you may not see it yet. First add it to your price list: on Services, add a service and tick 'Inspection for someone buying a car'. Customers can then book it on your booking page or in their account, and the AI receptionist can book it too. They give the car's registration, and confirm that the seller has agreed and that they can't cancel once it's been done.",
      "When you book it yourself, choose the customer and type the registration of the car they want to buy. The car is not added to their vehicles, so they get no reminders for it. If the booking says the car is on file for another customer, that may be the seller: don't tell the buyer whose it is or what work it has had.",
      "You can also go to the seller. In Settings → Booking, choose whether this branch does inspections at the garage, at the seller's address, or both, and how you charge for the visit: a set fee for the postcode areas you cover, or a price per mile there and back. With a set fee you can also go further, for a minimum fee plus a price per mile. Set your travel time and how many visits you can do at the same time. The buyer sees the call-out fee before they book and pays it with the inspection. You can also tick to suggest addresses as people type them, which sends what they type to Google Maps.",
      "If you take card payments, buyers who book online pay when they book. When you book for them, or set the call-out fee later, the confirmation has a link to pay the total online. The booking shows whether it's paid. Press 'Copy link' to copy the payment link. An unpaid booking still stands.",
      "A visit has its own row in the diary, with the drive shaded, and doesn't use a bay. The booking and the job show the seller's name, phone number and address with directions. If the miles couldn't be measured, the booking asks you to enter the call-out fee before you confirm it. If the seller isn't there, tap Visit wasted on the booking. The seller's details are deleted 30 days after the visit.",
      "On the job, press 'Start check'. Mark every item OK, Advise or Urgent, or tap Can't check and say why. There is no 'everything else OK' button because the buyer relies on each item. You can add photos and a rough repair cost to each problem.",
      "Record the mileage. The report compares it with past MOT tests and tells the buyer if it ever went down.",
      "Press 'Complete inspection' and choose the overall result ('No major problems found', 'Problems to negotiate on' or 'Serious problems found'). Then press 'Send report'. The buyer can print it or save it as a PDF. It says clearly that finance, theft and write-off were not checked.",
      "The report has an 'I bought this car' button. When the buyer taps it you get a notification, the car moves to their vehicles and its reminders start. If it was on file for someone else, nothing changes until someone with the Customers permission opens the inspection and confirms the new owner. They can also ask for a quote for the repairs, which you price up on the same page.",
    ],
    roles: "Bookings permission to do it · Quotes — send to send the report",
  },
  {
    id: "deferred",
    title: "Deferred work",
    persona: "staff",
    route: "/staff/deferred",
    roles: "Quotes — draft permission",
    purpose: "Work a customer turned down, or was told about but never booked, with its value.",
    steps: [
      "'Open pipeline' is the value of everything still outstanding at this branch. 'Recovered · this month' is the value of what came back.",
      "Each row shows the car, the customer, the work, the price, how long ago it was and how many follow-ups have gone. 'Declined' means they said no to it on a quote. 'Not quoted' means it was found on a health check but never priced in a quote.",
      "When the customer books from the link in a follow-up, the item moves to Recovered by itself. If they book another way, press 'Mark recovered'.",
      "Press 'Dismiss' to stop follow-ups on an item. You can give a reason. 'Reopen' brings it back and starts the count of days again.",
    ],
    notes: [
      "Items appear by themselves, from quotes a customer turned down in full or in part, and from health check findings that were sent but never quoted. Health checks may not be switched on for your garage yet.",
      "Automatic follow-ups need Pro or above. They go 14 and 30 days after the work was turned down, with a booking link, to customers who have agreed to marketing. They are being introduced gradually, so they may not be on for your garage yet. The Follow-ups column shows what has gone.",
    ],
  },
  {
    id: "tyre-care",
    title: "Tyre care",
    persona: "staff",
    route: "/staff/tyre-care",
    roles: "Reminders permission",
    purpose: "Rotation and alignment suggestions raised overnight, each with its evidence. Nothing reaches a customer until a person approves it.",
    prose: [
      "Tyre care is being introduced gradually. If it isn't in the menu under Grow, it may not be switched on for your garage yet.",
      "Every night, tyre care checks the vehicles of customers whose home branch is this one, and works out whether a tyre rotation or a wheel alignment check is genuinely due. It works from the car's estimated mileage (built from MOT tests, jobs, tyre checks and imported history), tread depths from tyre checks, MOT advisories about uneven wear, and recent steering or suspension work. Anything due is added to the Tyre care queue with the reason written out in plain English. Nothing is sent automatically.",
      "Each item is labelled 'Measured evidence' (a tread reading, an advisory or recent work) or 'Mileage estimate' (estimated miles since the last rotation only). Measured items are listed first. Chips on the row show what needs attention. 'Wheel setup not confirmed' means a rotation can't be sent until someone confirms the car has a standard setup on its vehicle page, because staggered or directional tyres can't be swapped front to back. 'MOT due in N days' suggests raising it at the MOT instead. A grey note means the customer was contacted recently.",
      "Review & send opens the message, pre-filled with plain wording that states the evidence. Edit it freely, or polish it with the AI assist menu. Tick email, SMS or both. A channel can only be ticked if the customer has agreed to marketing on it and has an email address or mobile number. A Book it in button (with the service already chosen), your branch details and an unsubscribe link are added automatically.",
      "If something doesn't look right, dismiss it and pick a reason: Wait for MOT, Already done elsewhere, Customer not interested, or Evidence looks wrong. Those reasons are how the thresholds get tuned. A dismissed item stays quiet for 90 days, and so does a car that has just been messaged or booked.",
      "The tabs follow each item through: To review, Sent, Booked (the customer booked through the link), Dismissed, and No longer due (the evidence stopped holding, for example because the work was recorded). Results → covers the last 90 days: how many sent messages led to a booking, paid revenue from those bookings, the dismissal rate with the top reasons, unsubscribes, and how much of the fleet has enough readings for an estimate.",
    ],
    notes: [
      "Balancing is never messaged to customers, because the signal is too weak. When it's due, the job page shows a 'Worth checking while it's in' prompt for the technician instead.",
      "Contact limits: a customer who had any automated message (an MOT, service or tax reminder, a follow-up or another tyre-care message) in the last 30 days can't be sent one, and nobody gets more than 6 tyre-care messages a year. The queue shows this before you open the message.",
      "The nightly check is switched on per branch in Automations → Tyre-care recommendations. Owners and admins can change the rotation and balance intervals there on Pro and above (6,000 and 12,000 miles unless you change them, for all your branches). Electric and hybrid cars automatically use a shorter interval.",
      "Each vehicle page shows its estimated mileage with the readings behind it, the wheel & tyre profile, and a log of rotations, alignments and balances. Record work there so it isn't suggested again.",
    ],
    troubleshooting: [
      { problem: "No Tyre care in the menu", fix: "Tyre care is being rolled out gradually. If it isn't in the menu, it isn't switched on for your account yet. It also needs the Reminders permission. Ask via the Support widget." },
      { problem: "The queue is empty", fix: "Check the nightly check is switched on for this branch in Automations. It only looks at customers whose home branch is this one, and a car needs at least two dated mileage readings (MOT history usually provides them). The Results page shows how much of the fleet has an estimate." },
      { problem: "Review & send is greyed out", fix: "One of three things. The wheel setup isn't confirmed (rotations only). Or the customer is inside a contact limit (messaged in the last 30 days, or already had 6 tyre-care messages this year). Or they have no marketing consent or contact details on any channel. The chips on the row say which." },
      { problem: "A car was suggested for work we've already done", fix: "Record the rotation or alignment under Wheel services on the vehicle page, and the mileage on the job. The item moves to 'No longer due' after the next nightly check. Or dismiss it now with 'Already done elsewhere'." },
    ],
  },
  {
    id: "authorisations",
    title: "Work authorisations",
    persona: "staff",
    route: "/staff/jobs",
    capture: { clickSequence: ["a[aria-label*='Full service']", "a[href*='/staff/authorisations/']"] },
    roles: "Bookings permission to sign at the counter · Quotes — send to ask by link",
    purpose: "A record of what the customer agreed to, for every approval.",
    steps: [
      "Every quote the customer approves makes a record by itself: the exact items and total, your terms, when they approved it and the internet address it came from.",
      "For a customer in front of you, open the job and press 'Authorise work'. They read the items, total and terms, then sign on the screen. If the work changes, press 'Re-sign at counter'.",
      "If the job goes too far over what they agreed, the job shows a warning. Press 'Request re-authorisation' to send them the new total by email and text. They approve or decline it from their phone, and you get a notification.",
      "Press 'View record →' on the job to see or print it. It helps if there's a dispute.",
    ],
    notes: [
      "A record never changes. If you edit the job, the quote or your terms later, the record still shows what the customer saw.",
      "Owners and admins set the terms, and how far over a job can go before you're warned, in Settings → Payments & Quotes, under Work authorisation.",
    ],
  },
  {
    id: "trade-accounts",
    title: "Trade & fleet accounts",
    persona: "staff",
    route: "/staff/customers",
    roles: "Invoices permission",
    capture: { clickToDetail: "a[href*='/staff/customers/']:has-text('Charlie Customer')" },
    purpose: "For customers who pay on account: payment terms, a credit limit, one monthly invoice and statements.",
    steps: [
      "On the customer's page, switch on Trade account. Open Account settings to set the payment terms, a credit limit and 'Consolidated monthly invoice', then press Save.",
      "The panel shows what they owe against the limit, including finished jobs you haven't invoiced yet.",
      "With a monthly invoice, finished jobs wait instead of being invoiced one by one. 'Raise consolidated invoice' puts a month's jobs on one invoice, one line per job. To do every trade account at this branch, open Invoices and press 'Run month end'.",
      "Use 'Record payment' when money arrives. It pays off the oldest invoices first, and anything left over is held as credit.",
      "'Statement' shows invoices and payments between two dates, with a running balance, to print or email. 'Email statement' on the panel sends this month's so far.",
    ],
    notes: [
      "If an account is over its credit limit, staff see a warning when they book in more work, and they can still carry on. An account with no limit never warns.",
      "Overdue trade accounts get one reminder covering all their late invoices, not one for each.",
      "Trade customers can see their balance, unpaid invoices and statement online under 'Your account', and pay the balance by card.",
    ],
  },
  {
    id: "profitability",
    title: "Job profitability",
    persona: "staff",
    route: "",
    noShot: true,
    roles: "On a job: Revenue & margin permission · In Reports: Reports permission or Accountant",
    purpose: "Gross profit on every job, in Reports and in the weekly email.",
    prose: [
      "Set your labour cost rate once, in Settings → Payments & Quotes → Labour rates. It is what an hour of a technician's time costs you. Give parts a unit cost as you add them; parts from your product list bring their cost with them. Every job then has a Job profitability box with gross profit, parts margin, labour and your effective labour rate. All of it is before VAT.",
      "Reports adds this up for a period: gross profit, margin and labour earned per hour, for jobs whose invoice was paid in it. The Monday email to owners, admins and accountants covers the last 30 days, with a short AI note on what is pulling profit down.",
      "Missing costs are never guessed. If a part has no cost, or the labour cost rate isn't set, gross profit shows a dash and the box says how many lines are missing a cost.",
      "When you order parts for a job and receive the purchase order, the price you paid goes onto the job, so its profit uses the real cost.",
    ],
    notes: ["The weekly email only goes out when an MOT or service is due soon or recently late, and each person can switch it off for themselves."],
  },
  {
    id: "website",
    title: "Your garage website",
    persona: "staff",
    route: "/staff/settings?tab=website",
    roles: "Owner · Admin",
    capture: { waitFor: "text=Your garage website" },
    purpose: "A one-page website at your booking address, made from what's already in AI Garage.",
    steps: [
      "Go to Settings → Website. Your services and prices, opening hours, branches and Google review link fill themselves in, and change when you change them elsewhere.",
      "Tick the parts you want to show, and add a line under your garage's name and an 'About us' text. 'Write it for me' drafts both from your AI setup, for you to check.",
      "Add up to 8 photos of your workshop.",
      "Tick 'Publish the website' and press Save. Untick it and save to go back to the simple welcome page.",
    ],
    notes: ["Search engines only list the website while it's published. Your booking page works either way."],
  },
  {
    id: "setup-chat",
    title: "Your first sign-in: the setup chat",
    persona: "staff",
    route: "",
    noShot: true,
    roles: "Owner",
    purpose: "The first thing a new owner sees: a chat that fills in your settings as you answer.",
    prose: [
      "The first time you sign in, you read and accept the Data Processing Agreement. Then Val, AI Garage's AI helper, asks short questions in a chat about your business and VAT, opening hours, bays, MOTs, prices, other branches, team, card payments, logo, customers and accounting. Most have buttons to choose from.",
      "Nothing reaches your customers while you do this. Opening hours, bays, the MOT arrangement and what the AI knows about you save straight away, with an Undo button. VAT, business details, prices, quote rules and new branches wait until you press Apply.",
      "Team invites are only sent when you press Send on each one. Buttons take you to Stripe, your accounting software, your logo and the customer import. The chat carries on when you come back.",
      "Press 'Skip to dashboard' to finish later. To open it again, go to Settings → Business and press 'Edit AI setup', then 'Guided chat'. 'Your answers' shows what the AI knows about your garage as one form.",
      "A branch you add later has its own shorter chat: Settings → Branches → 'Guided setup'.",
    ],
    notes: ["AI Garage switches the chat on, so you may not have it yet. Without it, you fill in the 'Your answers' form instead and do the rest in Settings."],
  },
  {
    id: "setup-checklist",
    title: "Getting set up (the checklist)",
    persona: "staff",
    route: "/staff",
    roles: "Owner · Admin",
    capture: { waitFor: "text=Getting set up" },
    purpose: "A list on the dashboard of what's left to set up. It ticks itself.",
    steps: [
      "The steps are opening hours, services and prices, bays, your team, card payments, your logo, your booking page and your first customer. Connecting your accounting software is optional.",
      "Press a step to go to the right page. It ticks itself when it's done, so there's nothing to tick by hand.",
      "Not sure how? 'Ask Val' beside a step opens Support with the question ready.",
      "Your booking page is live once you have opening hours and at least one service. Copy its link from the card and put it on Facebook and your Google Business Profile.",
      "The card goes when every step is done. You can also hide it, but it then goes for everyone and doesn't come back.",
    ],
    notes: ["No customers yet? 'Explore with sample data' adds six made-up customers, a week of bookings, some jobs and an invoice, each marked 'demo'. Press 'Wipe sample data' to remove them all. Your real records aren't touched."],
  },
  {
    id: "go-live",
    title: "Before you go live, and going live",
    persona: "staff",
    route: "/staff/go-live",
    roles: "Everyone can look · only the owner can go live",
    capture: { waitFor: "text=Go live" },
    purpose: "Set a branch up with your real data before any automatic message reaches a customer, then go live when you're ready.",
    steps: [
      "A new branch isn't live. You can import customers, add bookings and practise with jobs, and nothing automatic goes to customers. A blue strip says so at the top of each page, and the branch menu shows 'Not live'.",
      "Held until you go live: MOT, service and tax reminders, booking confirmations, overdue invoice reminders, feedback requests, follow-ups about work a customer put off, and quote reminders.",
      "Still sent: anything you send yourself, such as a quote, an invoice or a campaign. Staff invites, password resets and the weekly summary email also go out.",
      "Press 'What's waiting' on the blue strip to open this page. 'What will send' lists the messages being held, by type, with examples.",
      "'Messages on your first day' limits how many go out in the first 24 hours. The rest aren't lost. They go out over the next few days.",
      "Invoices that were already overdue before you went live aren't chased. Tick the box if you want them to be.",
      "Save any changes, then press 'Go live'. You can't undo it here. To stop a type of message afterwards, turn it off in Automations.",
    ],
    notes: [
      "Each branch goes live separately, so opening a second one doesn't affect the first.",
      "On the Starter plan, only booking confirmations and quote reminders go out by themselves. The other automatic messages need Pro or Growth.",
    ],
    troubleshooting: [
      { problem: "Nothing is listed as waiting", fix: "The app checks about once a day, so give it until tomorrow if you've just imported customers. There may also be nothing due yet." },
      { problem: "I turned an automation on but nothing sends", fix: "Nothing automatic goes out until the branch is live, whatever Automations says. Your choices are kept and start when you go live. Automations marked 'Needs Pro' don't run on Starter." },
      { problem: "I can't press Go live", fix: "Only the account owner can. If you are the owner, save your changes on the page first." },
      { problem: "Fewer messages than expected went out on the first day", fix: "That's the limit you set for the first day. The rest go out over the next few days." },
    ],
  },
  {
    id: "csat-pulse",
    title: "Feedback after a visit",
    persona: "staff",
    route: "",
    noShot: true,
    purpose: "Ask every customer how it went, and hear about problems privately.",
    prose: [
      "After a job is completed, the customer is asked to rate the visit from 1 to 5 stars. The request goes one way only: by email if you have their address, otherwise by SMS or WhatsApp if those are switched on. Each customer is asked at most once every 30 days, and never about a visit more than 14 days ago.",
      "A customer who gives 4 or 5 stars is sent on to your Google review page. A customer who gives 1 to 3 stars isn't. Their comments come to you privately, with a notification. Open it to go to the customer's page, where the message box is ready with a suggestion for putting things right.",
      "Each customer's ratings and comments are on their page, under Feedback. Reports has Customer ratings for the period you choose: the average rating, how many people replied, and how many were unhappy.",
    ],
    notes: [
      "This needs Pro or above. Turn it on or off for each branch, and choose how it's sent, under 'Feedback and reviews' in Automations.",
      "Add your Google review link in Settings. Without it, happy customers are thanked but not sent to Google.",
    ],
  },
  {
    id: "whats-new",
    title: "What's new",
    persona: "staff",
    route: "/staff/whats-new",
    purpose: "What has changed in the app, in plain words.",
    steps: [
      "A pop-up shows the latest changes once in each browser. Press 'Got it' to close it, or 'See all updates' to open this page. A garage that joined after those changes doesn't get the pop-up.",
      "In the menu, What's new is marked as new for two weeks after each update.",
      "Each change is marked New, Improved or Fixed, with a line about what it means for you.",
    ],
  },
  {
    id: "account",
    title: "My account",
    persona: "staff",
    route: "/staff/account",
    purpose: "Your own name, sign-in and weekly email.",
    steps: [
      "Press the circle with your initials, at the bottom of the menu, and choose Profile, Security or Notifications.",
      "Profile: change your name. Your email is what you sign in with, so contact support to change it.",
      "Security: press 'Add a passkey' to sign in with your face, your fingerprint or a security key. You can add one for each device and remove old ones. You change your password here too, and need your current one.",
      "Notifications: turn the 'Weekly summary email' on or off. It lists vehicles due an MOT or service. Only owners, admins and accountants get it, and it isn't sent in a week when nothing is due.",
    ],
    notes: ["If you see a reminder to set up two-factor sign-in, add a passkey and the reminder goes away."],
  },
  {
    id: "audit-log",
    title: "Audit log",
    persona: "staff",
    route: "/staff/audit-log",
    roles: "Owner · Admin",
    purpose: "Who did what, and when. Nobody can change it.",
    steps: [
      "Choose what to show: All, Money, Quotes, Bookings and jobs, Customers and cars, Messages, Products and suppliers, Staff and sign-in, Settings, or Support.",
      "To see one person's actions, search by their email.",
      "Each row shows when it happened, what happened, who did it, what it was about and the IP address. 'Customer or automatic' means no member of staff did it.",
      "Press the arrow on a row for the details. Press 'Older entries' at the bottom to go further back.",
    ],
  },
];

const staffFaq: Faq[] = [
  { q: "Why was I signed out?", a: "Everyone is signed out 12 hours after they sign in. It's a security limit. Anything you had saved is still there when you sign back in." },
  { q: "Why can't I see a page my colleague has?", a: "It depends on your permissions. Pages you can't use aren't in your menu. An owner or admin can change this on the Team page." },
  { q: "I changed a team role. Why does nobody have the new access?", a: "People keep the access they had when they were given the role. On the Team page, edit each person and choose the role again under 'Apply template'." },
  { q: "A customer says they didn't get an email. Where do I look?", a: "Check the email address on the customer's page, and ask them to look in their spam folder. Then open the booking, quote or invoice and send it again. The activity list on the customer's page shows if a reminder couldn't be delivered." },
  { q: "What happens when a customer replies to one of our emails?", a: "The reply goes to the address set for that branch in Settings → Branches, under 'Email for customers' replies'. If there isn't one, nobody gets it, and the email tells the customer so." },
  { q: "How do I close early on a bank holiday?", a: "Go to Settings → Booking and add special hours for that date, either closed or with different times. If a booking that day would fall outside them, move or cancel it first." },
  { q: "Where do I refund a customer?", a: "On the invoice. If they paid online by card, the money goes back to the card by itself. For anything else the app only records the refund, so give the money back yourself." },
  { q: "What's the difference between Reminders and Campaigns?", a: "Reminders tell a customer their MOT, service or tax is due, and don't need marketing consent. Campaigns are marketing to many customers at once, and only go to those who agreed to it." },
  { q: "Can I turn off some notifications?", a: "Not single types. The one choice is the weekly summary email, in your account under Notifications." },
  { q: "Where do I ask for a new feature?", a: "Open Support (the life-ring, top right), raise a ticket and choose 'Feature request'. If we decide to build it, your ticket is marked as planned." },
];

export const MANUAL: Manual = {
  title: "AI Garage — User Manual",
  subtitle: "An end-to-end guide to the customer portal and the staff back office.",
  parts: [
    {
      name: "How it works",
      blurb: "Start here — the concepts behind the screens.",
      sections: concepts,
      faq: conceptsFaq,
    },
    {
      name: "Customer guide",
      blurb: "For vehicle owners using the garage's online portal.",
      sections: customer,
      faq: customerFaq,
    },
    {
      name: "Staff guide",
      blurb: "For garage employees running the back office.",
      sections: staff,
      faq: staffFaq,
    },
  ],
};

const portalOf = (partName: string): string =>
  partName === "Customer guide" ? "customer" : partName === "Staff guide" ? "staff" : "concept";

/** Flat list of (portal, section) for the builder. */
export function allSections(): { portal: string; section: Section }[] {
  return MANUAL.parts.flatMap((p) =>
    p.sections.map((section) => ({ portal: portalOf(p.name), section })),
  );
}

/** Only the sections that have a UI to screenshot (used by the capturer). */
export function shotSections(): { portal: string; section: Section }[] {
  return allSections().filter(({ section }) => !section.noShot);
}
