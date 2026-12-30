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
      "The two sides share one database, so work flows through automatically. When a customer requests a booking, it lands on the garage's calendar. When the garage completes a job and raises an invoice, it appears in the customer's portal ready to pay. Nobody re-types anything.",
      "Each garage business is an 'organisation' and reaches its portal on its own web address (e.g. smith-motors.ai-garage.co.uk). An organisation can have several branches; staff switch their active branch from the top bar, while customers register once and are recognised at every branch.",
    ],
    notes: [
      "Rule of thumb: customers raise requests and approve/pay; staff do the work and the money. Everything a customer sees is produced by a staff action on the other side.",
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
      "1. Booking. A customer requests an appointment (or the garage books one in for them, or the AI receptionist takes the call). It shows on the calendar as 'scheduled'.",
      "2. Job. On the day, staff turn the booking into a 'job' on the workshop board and assign a bay and a mechanic. Parts and labour are added as line items as the work happens.",
      "3. Quote (if needed). If the mechanic finds extra work, they send the customer a quote — often with a photo or video. The customer approves or declines from their portal before that work goes ahead.",
      "4. Invoice. When the job is finished, staff raise an invoice from it. VAT, any plan discount and any membership credit are calculated automatically.",
      "5. Paid. The customer pays by card from their portal (or in person). The invoice flips to 'paid' and feeds the garage's revenue and reports.",
    ],
    notes: [
      "Example: Charlie books an MOT. The garage runs it, spots a worn brake disc, and sends a £140 quote with a photo. Charlie approves it on his phone. The garage fits the brakes, raises one invoice for the MOT + brakes, and Charlie pays by card — all without a phone call.",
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
      "Branch staff. Everyone else belongs to one or more branches with a branch role (manager, service advisor, mechanic…). What they can open is controlled by permission groups on the Team page — operational, financial, quotes, catalogue, sensitive and MOT. A page someone can't access simply doesn't appear in their navigation.",
      "Customers are org-wide: registering at one branch registers them with the whole garage group. Each customer has a home branch (used for reminders and marketing), while their vehicles remember the branch that services them.",
    ],
    notes: [
      "If a teammate says a page is 'missing', it's almost always a role or permission — an owner/admin can adjust it in Team & roles in under a minute.",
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
      "Card payments run through Stripe. Crucially, the garage is the 'merchant of record' — money goes directly into the garage's own connected Stripe account, never through AI Garage. AI Garage only takes a small platform fee on top. This keeps the garage in control of its takings, refunds and chargebacks.",
      "Deposits. A garage can require a deposit to approve a quote or hold a booking slot (set as a percentage in Settings, on every quote or only quotes above a set value). The deposit is taken up front and shown against the final invoice.",
      "No-show protection. For paid appointment types, the customer can save a card when booking; if they don't turn up, the garage can charge the agreed no-show fee.",
      "Spread the cost. On larger invoices the garage can offer regulated finance (e.g. Bumper) so the customer pays in instalments. The customer applies in a few taps from the invoice; the garage is still paid in full.",
    ],
    notes: [
      "Refunds are issued by the garage from its own Stripe account. AI Garage never holds customer funds, so a refund is always the garage's to make.",
    ],
  },
  {
    id: "memberships",
    title: "Membership plans & the 'funding gate'",
    persona: "public",
    route: "",
    noShot: true,
    diagram: "funding",
    purpose: "How prepaid service plans work — and why they're fair to both sides.",
    prose: [
      "A plan (e.g. 'Complete Care': one MOT + one service a year, plus 10% off everything else) is a prepayment, not credit. The customer pays monthly or annually, and the included services are drawn down as they're used.",
      "Included services are free at the point of booking only once the customer has paid in enough to cover them — the 'funding gate'. Until then, or once the period's allowance is used, the plan's everyday discount applies instead. This keeps the garage from ever being out of pocket and keeps the plan a simple prepayment in law.",
      "Onboarding. Covered services start 12 months after joining, unless the garage enrols the customer right after a full service + MOT — then they begin as soon as the plan is funded.",
      "Cancelling. A customer can cancel any time. They're refunded what they've paid in, minus any services already taken (charged at the normal walk-in price). They keep those services; nobody loses out. New plans also have a 14-day cooling-off period.",
      "Minimum terms. A minimum contract term only applies to business and fleet customers. Consumer plans never lock anyone in: cancelling is always available online from the customer portal in a couple of taps — no phone call or notice period required.",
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
      "Event messages follow the work: a booking confirmation, a quote link, an invoice or a payment receipt is sent by the branch where that work happens, with that branch's name and address on it — so a customer of a multi-branch group always knows which site to attend.",
      "Scheduled messages follow the customer: MOT/service reminders and marketing campaigns go out from the customer's home branch, and each customer is contacted once even if their vehicles are serviced at several branches.",
      "Channels. Email is always available; SMS and WhatsApp send where the garage has connected Twilio. Essential service messages (reminders, confirmations) send regardless of marketing consent; campaigns respect the customer's marketing opt-in.",
      "Overdue invoices get a gentle automatic chase (dunning); pending quotes get reminder emails on the schedule set in Settings; completed visits can trigger a feedback request with the garage's Google review link. How often each of these can reach a customer is set out in 'How often customers hear from you'.",
    ],
    notes: [
      "Customers manage marketing consent themselves in their portal Settings; staff can see (not edit) consent on the customer record.",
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
      "Booking confirmations and quote reminders go out on every plan. The other messages here need Pro or above: MOT, service and road-tax reminders, overdue invoice reminders, feedback requests and deferred-work follow-ups. If a trial or subscription ends they stop, and they start again with the same on/off choices on an upgrade.",
      "MOT, service and road-tax reminders go out 30 days before the due date by default (change the number of days, the channels and the time of day per branch in Automations). The same reminder never goes to the same vehicle on the same channel twice within 30 days.",
      "Booking confirmations go the day before the booking. Quote reminders go 3 and 7 days after a quote is sent, between 8:00 and 20:00, up to 2 reminders by default (Settings → Quote reminders). If a reminder window is missed, only one catch-up reminder goes, never a burst.",
      "Overdue invoice reminders go by email at 1, 7 and 14 days overdue: three reminders at most, then they stop. Each one also waits for the gap before it, so an invoice that is already several weeks overdue gets its first reminder, the second 6 days later and the final one 7 days after that, never three days in a row. Reminders stop as soon as the invoice is paid, and a customer never gets two on the same day. Trade account customers get one reminder covering all their overdue invoices instead of one per invoice.",
      "Feedback requests follow completed visits: at most one per customer every 30 days, sent on one channel, and never about a visit more than 14 days ago.",
      "Deferred-work follow-ups go 14 and 30 days after a repair was declined or advised (change the stages on the Automations card). A follow-up is held back if the customer had any other automatic message in the previous 7 days, so messages never stack up. They are marketing, so they only go to customers who have agreed to marketing messages, with an unsubscribe link.",
      "Tyre-care suggestions only go when a member of staff approves them. They're blocked if the customer had any automatic message in the last 30 days, and are limited to 6 a year. Like campaigns and win-back offers, they're marketing, so they only go to customers who have agreed to marketing messages.",
    ],
    notes: [
      "Nothing automatic reaches customers while a branch is prelive. On the day a branch goes live, a first-day limit spreads out anything that was waiting (see 'Prelive and going live').",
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
      "The EV / high-voltage sign (⚡). On a job, a lightning/high-voltage flag means the vehicle is electric or hybrid with dangerous high-voltage systems. Only mechanics with a valid EV (SERMI) qualification should work on it — the garage tracks who's qualified, and their certificate expiry, in Settings. It's a safety flag, not a service type.",
      "Booking & job statuses. Bookings move scheduled → in progress → complete (or cancelled / no-show). Jobs move open → completed → invoiced. Quotes move sent → viewed → approved / declined / expired. Invoices move draft → sent → paid (or overdue).",
      "Coverage labels (member booking). 'Included in your plan' means £0 to pay; 'member price' means the plan discount has been applied to the amount shown.",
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
      "Stripe — card payments, deposits and payouts, straight into the garage's own account (see Payments).",
      "Xero, QuickBooks or Sage — accounting. Connect one and invoices, payments and refunds sync across so the books stay tidy without double entry — the digital link Making Tax Digital expects.",
      "DVLA & DVSA — UK vehicle data. Enter a registration and the make/model, MOT history and recalls are pulled in automatically; MOT due dates are kept fresh.",
      "Twilio — SMS and WhatsApp for reminders, booking confirmations and the AI receptionist's text replies.",
      "Email (Resend) — transactional email: quotes, invoices, reminders and review requests.",
      "Passkeys — modern, phishing-resistant sign-in (Face ID / fingerprint / security key) for staff and customers, instead of passwords.",
    ],
    notes: [
      "Integrations are optional and set up in staff Settings → Integrations. The app works without them; connecting each one removes manual work (e.g. no re-keying invoices into the accounting package — re-keying is also the thing Making Tax Digital rules don't allow).",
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
      "Every staff page has a Support button (the life-ring, top right, next to the bell). It opens a small panel with an assistant that answers from this manual and from the garage's own settings — opening hours, connected integrations, services — and it respects roles, so it will never reveal something the signed-in person couldn't see in the app.",
      "The account owner can also ask it to change settings, for example 'change Saturday hours to 9 to 1' or 'ask for a 20% deposit on quotes over £500'. It shows a card with the new value and the current one, and nothing changes until the owner presses Apply. Undo puts it back.",
      "It can also pick up setup steps that were skipped or didn't work: look up the company on Companies House, draft team invites (each one is only emailed when the owner presses Send), and show buttons to connect Stripe or accounting, upload a logo or import customers.",
      "When the assistant can't help, 'Still stuck? Raise a ticket' sends the question to the AI Garage team with helpful context attached automatically (the page you were on, your branch and role, and an optional screenshot you can switch off).",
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
  { q: "Who holds the money when a customer pays?", a: "The garage. Payments go straight into the garage's own Stripe account — AI Garage never holds funds, it only takes a small platform fee per transaction." },
  { q: "What happens if we disconnect Stripe or our accounting package?", a: "Past data is untouched. Customers simply can't pay online (Stripe) or invoices stop syncing (Xero/QuickBooks/Sage) until you reconnect it in Settings (Payments & Quotes for Stripe, Integrations for accounting) — and anything issued in the meantime backfills automatically once reconnected." },
  { q: "Why can't a colleague see a page I can see?", a: "Roles and permissions. Pages a person can't access are hidden from their navigation entirely. An owner or admin can change their permissions on the Team page." },
];

// ── Part 1 — Customer guide ──────────────────────────────────────────────────
const customer: Section[] = [
  {
    id: "register",
    title: "Create your account",
    persona: "public",
    route: "/register",
    purpose: "Register once with your garage to track your vehicles, bookings and invoices in one place.",
    steps: [
      "Enter your full name, email and mobile number.",
      "Pick your home garage — the branch you usually visit (skipped if the garage has a single location).",
      "Agree to the garage's privacy policy, then submit. We'll email you a confirmation link — click it to confirm your email and you'll be signed in.",
      "Add your vehicle by registration — the make, model and MOT due date fill in automatically from the DVLA.",
    ],
    notes: ["One account covers every branch of the same garage group — you don't register twice."],
    troubleshooting: [
      { problem: "\"An account already exists for this email\"", fix: "You've registered before — use Sign in instead, and the email-link option if you've forgotten the password." },
      { problem: "\"Please confirm your email first\", or the confirmation link has expired", fix: "On the sign-in page choose Email link and enter your email. The new link confirms your account and signs you in." },
      { problem: "Your registration plate isn't recognised", fix: "Double-check the plate. If it's a very new or imported vehicle the DVLA record may lag — you can still add it manually and the garage can fix details later." },
    ],
  },
  {
    id: "login",
    title: "Sign in",
    persona: "public",
    route: "/login",
    purpose: "Get back into your portal — by a one-tap email link or your password.",
    steps: [
      "Choose 'Email link' to be sent a secure one-time sign-in link (nothing to remember), or 'Password' if you've set one.",
      "Enter your email (and password if using that tab).",
      "Open the email link on the same device, or press 'Sign in', to land on your dashboard.",
    ],
    troubleshooting: [
      { problem: "The email link never arrives", fix: "Check spam/junk first. The link is one-time and expires — request a fresh one rather than reusing an old email." },
      { problem: "Forgotten password", fix: "Use 'Forgotten password?' on the password tab, or simply switch to the email-link tab — no password needed." },
    ],
  },
  {
    id: "dashboard",
    title: "Your dashboard",
    persona: "customer",
    route: "/dashboard",
    purpose: "Your home screen: every vehicle with its MOT, service and tax status, plus upcoming visits.",
    steps: [
      "Each vehicle card shows MOT, service and tax due dates with a colour cue: red (overdue), amber (due within 30 days), grey (later).",
      "'Action needed' flags a vehicle with something overdue so it stands out.",
      "Use 'Book an appointment' to start a booking already filled in with your details.",
      "Upcoming bookings and recent invoices sit below; tap any to open it.",
    ],
    notes: ["See 'Badges & signs' in How it works for exactly what the colours mean."],
  },
  {
    id: "mot-history",
    title: "MOT history",
    persona: "customer",
    route: "/dashboard",
    capture: { clickSequence: ["button:has-text('AB19 CDE')", "a[href*='/dashboard/mot/']"] },
    purpose: "The full official DVSA MOT test history for a vehicle, including past advisories.",
    steps: [
      "Open a vehicle's MOT history from its dashboard card ('View full MOT history').",
      "Each past test shows pass or fail, the mileage, and any advisory or failure items.",
      "Use it to spot recurring advisories — they often become failures the following year — then 'Book an appointment' to get them sorted.",
    ],
    notes: ["This is the same data as gov.uk, kept next to the booking button so you can act on it."],
  },
  {
    id: "book",
    title: "Book an appointment",
    persona: "customer",
    route: "/dashboard/book",
    purpose: "Request a visit: choose branch, service, vehicle and a preferred time.",
    steps: [
      "Pick the branch (if the garage has more than one) and the service you need.",
      "Choose the vehicle and a time. Only times with room are offered; times that are taken are crossed out.",
      "If the service is covered by your plan you'll see a green 'Included in your plan' note and pay nothing; otherwise any deposit or fee is shown before you confirm.",
      "Submit the request — the garage confirms the slot and you get a notification.",
    ],
    notes: ["'Pay now to confirm' appears only when the service has a price and the garage takes card payments. Covered plan services skip payment entirely."],
    troubleshooting: [
      { problem: "The date you want isn't offered", fix: "The branch is closed that day (weekly hours or a one-off closure). Pick another day or contact the garage directly." },
      { problem: "A plan service isn't showing as included", fix: "Your plan may not have accrued enough yet (plans are prepayments — see 'Membership plans' in How it works) or this period's allowance is used. The member discount still applies." },
    ],
  },
  {
    id: "quotes",
    title: "Quotes",
    persona: "customer",
    route: "/dashboard/quotes",
    purpose: "Extra work the garage has recommended, waiting for your decision.",
    steps: [
      "Quotes awaiting your response sit at the top; approved or declined ones move to history.",
      "Open a quote to see the line items, any inspection photo or video, and the total.",
      "Approve to authorise the work, decline if you don't want it, or rebook to pick a new slot.",
    ],
  },
  {
    id: "quote-detail",
    title: "Reviewing a quote",
    persona: "customer",
    route: "/dashboard/quotes",
    capture: { clickToDetail: "a[href*='/dashboard/quotes/']" },
    video: { caption: "Watch: opening a quote, reviewing the items and approving it — about 20 seconds." },
    purpose: "The detail of a single quote, with everything you need to decide.",
    steps: [
      "Review each recommended item and its price; watch the inspection video if one is attached.",
      "Approve & authorise the work, or decline it.",
      "If a deposit is required, pay it securely here to lock in the booking.",
    ],
    troubleshooting: [
      { problem: "The quote has expired", fix: "Quotes are valid for a set number of days. Ask the garage to reissue it — prices are then re-confirmed." },
    ],
  },
  {
    id: "history",
    title: "Service history",
    persona: "customer",
    route: "/dashboard/history",
    purpose: "A record of completed work across all your vehicles.",
    steps: [
      "Jobs are grouped by vehicle, newest first.",
      "Open any job to see the line items, related quotes and any tyre-check results.",
    ],
  },
  {
    id: "documents",
    title: "Documents",
    persona: "customer",
    route: "/dashboard/documents",
    purpose: "One place for your invoices, inspection reports, service records and MOT links.",
    steps: [
      "Invoices, inspection reports (DVIs) and service records are grouped by type.",
      "Open an invoice to view or pay it; open a report to read the inspection findings.",
      "MOT history links jump straight to the official gov.uk record.",
    ],
  },
  {
    id: "invoice",
    title: "Invoices & paying",
    persona: "customer",
    route: "/dashboard/documents",
    capture: { clickToDetail: "a[href*='/invoice/']" },
    purpose: "View an invoice in full and pay it by card.",
    steps: [
      "Line items, VAT and any membership credit or discount are itemised; savings show in green.",
      "Press 'Pay now' to pay securely by card.",
      "Use 'Spread the cost' to apply for finance where the garage offers it and the amount qualifies.",
      "Print or save a PDF copy for your records.",
    ],
    notes: ["Membership credits and plan discounts are applied automatically before you pay — you never need to enter a code."],
    troubleshooting: [
      { problem: "Card payment failed", fix: "The invoice stays open — just press 'Pay now' and try again (or another card). If it keeps failing, your bank may be declining the payment; the garage can also take payment in person." },
      { problem: "'Spread the cost' isn't showing", fix: "Finance appears only where the garage has enabled it and the invoice amount qualifies. Ask the garage about their threshold." },
    ],
  },
  {
    id: "plans",
    title: "Plans & membership",
    persona: "customer",
    route: "/dashboard/plans",
    purpose: "Manage your service plan — what's included, what's left this period, and how to cancel.",
    steps: [
      "Active plans show the included services and how many of each you have left this period (e.g. 'MOT 0 of 1 left').",
      "Available plans can be subscribed monthly or annually.",
      "'Cancel plan' stops the plan immediately and refunds your unspent balance.",
    ],
    notes: [
      "How included services work is explained fully under 'Membership plans & the funding gate' in How it works — in short: a covered service is free once your payments cover it; otherwise the member discount applies.",
      "Cancelling refunds what you've paid in, minus any services already taken at the normal walk-in price. New plans have a 14-day cooling-off period. Consumer plans have no minimum term — you can cancel online any time, right from this page.",
    ],
  },
  {
    id: "settings",
    title: "Settings",
    persona: "customer",
    route: "/dashboard/settings",
    purpose: "Your contact preferences and home garage.",
    steps: [
      "Toggle marketing email and SMS consent — essential service reminders are sent regardless.",
      "Change your home garage (the branch you usually visit) if the garage has multiple locations.",
    ],
  },
  {
    id: "health-check-report",
    title: "Your vehicle health check report",
    persona: "customer",
    route: "",
    noShot: true,
    purpose: "The garage's inspection findings, with photos — approve work item by item.",
    prose: [
      "After an inspection the garage sends a link to your vehicle's health report — no login needed. Each finding shows a photo, how urgent it is (red = needs attention now, amber = keep an eye on it) and a price to put it right.",
      "Tick the items you want done and approve — they go straight onto the garage's job. Anything you decline is kept on your vehicle's record so it isn't forgotten next time.",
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
    notes: ["You'll get at most one automated message from the garage in any 30 days, and no more than six tyre-care suggestions a year."],
  },
  {
    id: "account",
    title: "Your account (trade & fleet)",
    persona: "customer",
    route: "/dashboard/account",
    purpose: "For account customers: your balance, open invoices and monthly statement.",
    steps: [
      "The balance card shows what's on account — invoiced amounts plus work awaiting the monthly invoice — with aged totals.",
      "Open invoices show exactly what's left to pay after part-payments.",
      "The statement shows each month's invoices and payments with a running balance; use the arrows to look back.",
    ],
    notes: ["Only visible if the garage has set you up as an account customer — ask them about payment terms."],
  },
];

const customerFaq: Faq[] = [
  { q: "Do I have to pay online?", a: "No — online card payment is a convenience. You can always pay at the garage; the invoice simply stays open until it's settled either way." },
  { q: "Will I get reminded before my MOT?", a: "Most garages send MOT and service reminders as the due date approaches, by email (and SMS where enabled). If yours hasn't reminded you before, ask them. These are service messages, separate from marketing." },
  { q: "Can I stop marketing messages but keep reminders?", a: "Yes. Settings → toggle marketing email/SMS off. Reminders and booking confirmations still arrive because they're about your vehicle, not marketing." },
  { q: "How often will the garage message me?", a: "Only when there's a reason. You'll get an MOT, service or tax reminder about a month before it's due, a confirmation the day before a booking, and up to two reminders about a quote you haven't answered. If an invoice goes unpaid, there are up to three reminders spread over about two weeks, never two on consecutive days. Suggestions and offers only come if you've agreed to marketing, and the garage's system spaces its automatic messages out so they don't pile up." },
  { q: "How do I cancel my plan?", a: "Plans page → Cancel plan. It stops immediately and refunds your unspent balance (services already used are charged at the normal price). Consumer plans have no minimum term." },
  { q: "Is my card stored?", a: "Card details are held by Stripe, the payment provider — the garage and AI Garage never see the full number. Saving a card is optional and only used for the purposes shown when you save it (e.g. no-show protection)." },
];

// ── Part 2 — Staff guide (garage employees) ─────────────────────────────────
const staff: Section[] = [
  {
    id: "login",
    title: "Staff sign-in",
    persona: "public",
    route: "/staff/login",
    purpose: "Sign in to the garage's back office. Owners and admins use multi-factor (passkey) sign-in.",
    steps: [
      "Enter your work email and password.",
      "If prompted, complete passkey verification (Face ID / fingerprint / security key).",
      "Multi-branch staff pick a branch next; everyone else lands straight on the dashboard.",
    ],
    troubleshooting: [
      { problem: "Signed out in the middle of a shift", fix: "Sessions end automatically 12 hours after sign-in — a security measure, not a fault. Sign back in and carry on." },
      { problem: "Locked out / forgotten password", fix: "An owner or admin can reset your access from Team & roles. Owners use the password reset link on the sign-in page." },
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
      "Use 'Clock in', 'Pause', 'Resume' and 'Clock out' to record time. You can be clocked on to one job at a time.",
      "Under 'Items', add parts from your products, services from your price list, labour or anything else. The total updates as you go. People with the Revenue & margin permission also see the job's profit.",
      "'Suggest parts (AI)' lists parts for this work and car, using your own prices where you stock them. Nothing goes on the job until you press 'Add' on a part. Check that each part fits.",
      "Not sure how long a job takes? Describe the labour line and press 'Suggest' ('Estimate hours' on a quote). You see your garage's own time, worked out from at least three similar jobs your mechanics clocked, next to an AI estimate. Tap the one you want, or type your own hours. Your own time uses the same car where there are enough of those jobs, links to the latest ones, and warns you if you usually charge less than the work takes. Only completed jobs with one labour line count, because time is clocked for the whole job.",
      "Hands busy? Under 'Voice notes', press 'Start recording' and say what you found and fitted. Press 'Stop', correct the words if you need to, then press 'Turn into items'. Remove anything that's wrong before you add them. The items go on at £0.00, so set each price afterwards.",
      "Customer at the counter? Under 'Work authorisation', press 'Authorise work'. They read the items, the total and your terms, then sign on the screen. Add the items first.",
      "Found extra work? Make a quote on the job, with a video if it helps. When the customer approves it, the items go on the job and their agreement is kept as an authorisation.",
      "Run a health check or record tyre checks from the job. Health checks are switched on by AI Garage, so you may not see them yet.",
      "Keep paperwork with the job: 'Add PDF' under Documents stores inspection reports, authorisations and old invoices, up to 20 MB each. Only staff can open them, and they're removed if the job is deleted or the customer is erased. AI Garage switches this on, so you may not see it yet.",
      "Where AI summaries are on, press 'Summarise' next to a PDF for a short staff-only summary with page links. It is saved for the whole team; click its line to open or close it. You also get a warning if the PDF's registration doesn't match the job. Check it against the PDF before you act on it.",
      "Press 'Mark complete' when the work is done. Parts from your products come out of stock and the booking is completed.",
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
    purpose: "The customer directory, searchable across the whole organisation.",
    steps: [
      "Search by name, email or phone; results paginate.",
      "Open a customer to see vehicles, reminders, memberships and GDPR tools.",
      "Add a new customer with 'New customer', or bring a whole book across with Import.",
    ],
  },
  {
    id: "customer-detail",
    title: "Customer detail",
    persona: "staff",
    route: "/staff/customers",
    capture: { clickToDetail: "a[href*='/staff/customers/']:not([href$='/import']):not([href$='/new'])" },
    purpose: "Everything about one customer across tabs: overview, vehicles, reminders, memberships.",
    steps: [
      "Overview shows contact details and marketing consent (view-only — the customer controls consent), the Trade account panel for account customers, and any past invoices imported from a previous system.",
      "Vehicles lists each car with MOT/service dates; add one by registration. Imported service history and outstanding deferred work show beneath.",
      "The Memberships tab lists plans; staff can bring plan benefits forward when a customer enrols right after a service + MOT.",
      "Reminder history records every MOT/service nudge sent and whether it was delivered.",
      "GDPR tools (owner/admin): export the customer's data, or erase them permanently.",
    ],
  },
  {
    id: "customers-import",
    title: "Importing from your old system",
    persona: "staff",
    route: "/staff/customers/import",
    purpose: "Move customers, vehicles, service history, reminder dates and past invoices in from CSV.",
    steps: [
      "Pick what you're importing: customers & vehicles first, then service history, reminder dates and past invoices.",
      "Upload the CSV. Known exports (TechMan, Garage Hive, Autowork Online) map their columns automatically; anything else auto-matches by header, and 'Suggest mapping with AI' can propose the rest — you always confirm.",
      "Check the preview: what will be created, plus every skipped row with its reason. Nothing is saved yet.",
      "Import. If anything fails mid-way the whole batch rolls back — nothing partial is ever kept.",
    ],
    notes: [
      "Order matters: customers & vehicles first — everything else matches on registration or email.",
      "Imported history and past invoices are badged 'imported history' and kept out of your jobs, revenue and reports. Reminder dates only fill blanks unless you tick overwrite.",
      "Imports don't email anyone — customers are simply ready in the directory for the next booking.",
    ],
    troubleshooting: [
      { problem: "Rows skipped with 'no vehicle with registration…'", fix: "Import customers & vehicles first, then re-run the history/reminders file — matching is by registration." },
      { problem: "Dates rejected", fix: "Use dd/mm/yyyy or yyyy-mm-dd. If the file went through Excel, check it didn't switch dates to US format." },
    ],
  },
  {
    id: "quotes",
    title: "Quotes",
    persona: "staff",
    route: "/staff/quotes",
    purpose: "Job and standalone quotes through their whole lifecycle.",
    steps: [
      "Filter by status (draft, pending, approved, declined, expired) or search.",
      "Track which quotes the customer has viewed and responded to.",
      "Create a new quote, attach a photo or video, and send it for approval.",
    ],
    troubleshooting: [
      { problem: "Customer didn't get the quote", fix: "Open the quote and re-send. The link needs no login — check spam and that the email on the customer record is right." },
      { problem: "Quote expired before they answered", fix: "Reissue it (revise) — validity days are set in Settings → Payments & Quotes." },
    ],
  },
  {
    id: "quote-new",
    title: "Creating a quote",
    persona: "staff",
    route: "/staff/quotes/new",
    purpose: "Build a priced recommendation the customer can approve from their phone.",
    steps: [
      "Pick the customer and vehicle (or quote a walk-in by contact details).",
      "Add line items from your services and products, or free-type; set quantities and prices.",
      "Attach an inspection photo or video — approval rates jump when the customer can see the problem.",
      "Send. The customer gets a secure link (no login needed) to approve, decline or pay a deposit.",
    ],
  },
  {
    id: "invoices",
    title: "Invoices",
    persona: "staff",
    route: "/staff/invoices",
    roles: "Branch staff with financial permission · Owner · Admin · Accountant",
    purpose: "The invoice register with status totals and search.",
    steps: [
      "Filter by status — draft, sent, paid, overdue — or search by customer or number.",
      "Totals by status sit across the top so you can see what's outstanding.",
      "Open an invoice to send it, record a payment or issue a refund.",
      "Run month end (top right) raises one consolidated invoice per account customer for the month's unbilled jobs.",
    ],
  },
  {
    id: "invoice-detail",
    title: "Inside an invoice",
    persona: "staff",
    route: "/staff/invoices",
    roles: "Branch staff with financial permission · Owner · Admin · Accountant",
    capture: { clickToDetail: "tr:has-text('INV-DEMO-001') a[href*='/staff/invoices/']" },
    purpose: "Send, take payment, credit or refund one invoice.",
    steps: [
      "Line items, VAT and any plan credit/discount are itemised exactly as the customer sees them.",
      "Send (or re-send) by email; the customer pays from the link — or record a payment taken in person.",
      "Issue a credit note or refund where needed; everything lands in the audit log.",
      "On Pro and above, overdue invoices are chased automatically by email at 1, 7 and 14 days overdue (three reminders at most, spaced out even for old debt); you can see what's been sent.",
    ],
    troubleshooting: [
      { problem: "Customer paid but it shows unpaid", fix: "Card payments mark themselves within moments. For bank transfers or cash, record the payment manually here." },
      { problem: "An overdue invoice isn't being chased", fix: "Check the usual reasons. The garage is on Starter (automatic chasing needs Pro). The customer has no email address. All three reminders have already gone. The invoice was already overdue when the branch went live (older debt is collected by hand unless the owner opted in on the Go-live screen). It's a sample invoice. Or Overdue invoice reminders is switched off for this branch in Automations. The next reminder may also just be waiting for its gap: 6 days after the first, 7 after the second." },
    ],
  },
  {
    id: "revenue",
    title: "Revenue",
    persona: "staff",
    route: "/staff/revenue",
    roles: "Owner · Admin · Accountant",
    purpose: "Cash-flow at a glance with a monthly trend.",
    steps: [
      "See this month's revenue, year-to-date, paid, outstanding and overdue.",
      "Refunds come off in the month you give them, so earlier months don't change.",
      "The trend chart plots monthly revenue; org roles can view all branches or just one.",
    ],
  },
  {
    id: "reports",
    title: "Reports",
    persona: "staff",
    route: "/staff/reports",
    roles: "Owner · Admin · Accountant",
    purpose: "Analytics: profitability, VAT, aged debt, labour productivity and bay utilisation.",
    steps: [
      "Pick a period — this month, year-to-date or a custom range.",
      "Profitability shows gross profit, margin % and your effective labour rate for jobs paid in the period.",
      "Review the VAT summary and aged-debtor buckets (current, 1–30, 31–60, 60+ days) — aged debt is what's actually outstanding after part-payments.",
      "Productivity and utilisation break billable hours down by mechanic.",
      "Customer ratings shows the average score, how many customers replied and how many were unhappy.",
    ],
  },
  {
    id: "finance",
    title: "Finance applications",
    persona: "staff",
    route: "/staff/finance",
    roles: "Owner · Admin · Accountant",
    purpose: "Track 'spread the cost' finance applications against invoices.",
    steps: [
      "Each application shows the invoice, provider, amount and current state.",
      "The garage is paid in full by the provider — the customer repays them in instalments.",
    ],
    notes: ["Finance appears to customers only where it's enabled and the invoice amount qualifies."],
  },
  {
    id: "services",
    title: "Services",
    persona: "staff",
    route: "/staff/services",
    purpose: "Your service catalogue and pricing.",
    steps: [
      "Services are grouped by category (MOT, servicing, brakes, tyres…).",
      "Add a service or edit its price, duration, VAT treatment and active flag.",
      "Duration drives the calendar slot length; price drives the booking and quote defaults.",
    ],
  },
  {
    id: "products",
    title: "Products",
    persona: "staff",
    route: "/staff/products",
    purpose: "Parts inventory with stock levels and reorder points.",
    steps: [
      "Edit name, SKU, cost and unit price, stock quantity and reorder level inline.",
      "Stock at or below the reorder level flags items to order — the dashboard's 'low stock' tile counts them.",
      "Restock through Purchase orders; receiving a PO tops the quantities back up.",
    ],
  },
  {
    id: "suppliers",
    title: "Suppliers",
    persona: "staff",
    route: "/staff/suppliers",
    purpose: "The address book behind purchase orders, and how orders reach each supplier.",
    steps: [
      "Keep each parts supplier's contact details and notes in one place.",
      "Suppliers feed the purchase-order form — pick one instead of retyping details.",
      "The Ordering badge shows how orders reach that supplier: Order email, Punch-out, Email + link, Off, or Not set up. Click it to set it up.",
      "Order email — where the parts desk receives the order. Leave it blank to use the supplier's contact email.",
      "Catalogue link — the supplier's own search page. {reg} and {query} are filled in with the vehicle and the part you're looking for.",
      "Trade account number — printed on the order so the factor can price it against your account.",
    ],
    notes: [
      "Ordering is per branch: each branch sets up its own suppliers and its own trade accounts.",
      "Any credentials you enter are encrypted and never shown again — you can replace them, but not read them back.",
    ],
    troubleshooting: [
      {
        problem: "The Ordering badge says \"Incomplete\".",
        fix: "The supplier is switched on but has neither an order email nor a catalogue link. Add one of the two and save.",
      },
      {
        problem: "Saving the catalogue link is rejected.",
        fix: "It must be a full web address starting http:// or https:// — copy it from your browser's address bar on the supplier's search page.",
      },
    ],
  },
  {
    id: "purchase-orders",
    title: "Purchase orders",
    persona: "staff",
    route: "/staff/purchase-orders",
    purpose: "Order parts from suppliers, send the order, and receive them into stock.",
    steps: [
      "Raise a PO against a supplier; add product lines and quantities.",
      "Low on stock lists the parts at or below their reorder level that aren't on an order yet, grouped by supplier. Order parts fills in an order for that supplier — check the amounts, then Create order.",
      "To order parts for one job, open the job and use Order parts for this job. When you receive that order, the price you paid goes onto the job, so its profit uses the real cost.",
      "Send to supplier appears once that supplier has ordering set up. With an order email the order is sent for you and the PO becomes Ordered.",
      "If the supplier only has a catalogue link, you get an Open supplier basket link instead — nothing has been sent, so finish the order on their site and then use Mark ordered.",
      "Import confirmation — paste the supplier's confirmation email or printout. We read their order reference and update the line costs to the prices they confirmed.",
      "Mark lines received when the parts arrive — stock levels update automatically.",
      "Part-receipts are fine: receive what turned up, the rest stays on order.",
    ],
    notes: [
      "The order email names the branch that placed it, your trade account number and your PO reference, so the parts desk can price and match it.",
      "Suggested amounts bring a part up to twice its reorder level. A supplier is filled in when the name on the product matches one of your saved suppliers.",
      "A line left at £0 doesn't change the job's cost.",
      "Importing a confirmation only changes the costs it can match with confidence — anything it can't place is reported so you can check it by hand.",
    ],
    troubleshooting: [
      {
        problem: "There's no \"Send to supplier\" button.",
        fix: "Either the PO has no supplier, it isn't a draft any more, or that supplier has no ordering set up — check the Ordering badge on the Suppliers page.",
      },
      {
        problem: "The order was sent but the PO still shows as a draft.",
        fix: "Rare, and it means the send succeeded but the status didn't save. Don't send again — use Mark ordered.",
      },
      {
        problem: "\"Couldn't read an order reference or any part lines from that text.\"",
        fix: "Paste the part of the confirmation that lists the parts, one per line, with quantity and price. Headed totals like Subtotal/VAT are ignored on purpose.",
      },
      {
        problem: "The import matched fewer lines than the confirmation shows.",
        fix: "It matches on SKU first, then on the description. Lines it can't place are counted separately — update those costs by hand.",
      },
    ],
  },
  {
    id: "plans",
    title: "Service plans",
    persona: "staff",
    route: "/staff/plans",
    purpose: "Create and manage membership plans (e.g. MOT + service every 12 months).",
    steps: [
      "Set the plan name, monthly/annual price and included items (service + quantity per period).",
      "Add an everyday member discount that applies once the included allowance is used.",
      "Active subscriptions per plan are shown; prices sync to Stripe.",
    ],
    notes: ["Included services follow the prepayment funding gate — see 'Membership plans & the funding gate' in How it works."],
  },
  {
    id: "reminders",
    title: "Reminders",
    persona: "staff",
    route: "/staff/reminders",
    purpose: "Send MOT, service and tax reminders to customers.",
    steps: [
      "Vehicles due in the next 60 days are listed.",
      "Compose and send a reminder by email, SMS or push; the history shows delivery status.",
    ],
    notes: ["On Pro and above, most reminders also go out automatically and this page is for sending one by hand. See Automations to schedule them."],
  },
  {
    id: "automations",
    title: "Automations",
    persona: "staff",
    route: "/staff/automations",
    roles: "Owner · Admin",
    purpose: "The scheduled messages that run without you: reminders, digests, dunning, review requests.",
    steps: [
      "Each automation shows its schedule and when it last ran.",
      "Reminders nudge customers ahead of MOT/service dates; dunning chases overdue invoices gently; review requests follow completed visits.",
      "Turn an automation on or off per branch; sending respects each customer's contact consent.",
    ],
    notes: [
      "On Starter, booking confirmations, the weekly digest and Tyre-care recommendations run. The rest are marked Needs Pro and start on an upgrade, with the on/off choices you had before.",
      "Two automations never message customers themselves. The weekly digest goes to staff, and Tyre-care recommendations (where enabled) fills the Tyre care queue for staff to review.",
      "Overdue invoice reminders follow a fixed 1 / 7 / 14-days-overdue schedule with the gaps kept even for old debt. The full schedule and limits for every automation are in 'How often customers hear from you'.",
    ],
  },
  {
    id: "campaigns",
    title: "Campaigns",
    persona: "staff",
    route: "/staff/campaigns",
    roles: "Owner · Admin",
    purpose: "One-off marketing to your customer base — promotions, announcements, seasonal pushes.",
    steps: [
      "Write the message and choose the audience; the recipient count shows before you send.",
      "Send by email or SMS. Only customers with marketing consent are included, automatically.",
      "Each customer is contacted once, from their home branch.",
    ],
    notes: ["Campaigns are gated by your AI Garage subscription tier — the page tells you if an upgrade is needed."],
  },
  {
    id: "win-back",
    title: "Win-back",
    persona: "staff",
    route: "/staff/win-back",
    roles: "Owner · Admin",
    purpose: "Customers who've drifted — vehicles overdue a visit — ready for a nudge.",
    steps: [
      "The list surfaces vehicles with no recent visit and an MOT or service now due.",
      "Reach out directly or fold them into a campaign.",
    ],
  },
  {
    id: "fleet",
    title: "Fleet",
    persona: "staff",
    route: "/staff/fleet",
    purpose: "Business customers with multiple vehicles, managed as one account.",
    steps: [
      "Each fleet company groups its vehicles, bookings and invoices under one umbrella.",
      "Open a fleet to see all its vehicles and their MOT/service status in one table.",
      "Fleet plans can carry minimum terms (unlike consumer plans).",
    ],
  },
  {
    id: "courtesy-cars",
    title: "Courtesy cars",
    persona: "staff",
    route: "/staff/courtesy-cars",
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
    roles: "Owner · Admin",
    purpose: "Answers missed calls by text, quotes services and books customers into real slots.",
    steps: [
      "Connect a phone number (Twilio) and switch the receptionist on.",
      "It texts back callers you missed, answers service/price questions from your catalogue, and offers genuine free slots.",
      "Review its conversations here — every booking it makes lands on the calendar like any other.",
    ],
  },
  {
    id: "notifications",
    title: "Notifications",
    persona: "staff",
    route: "/staff/notifications",
    purpose: "The bell, and the archive behind it.",
    steps: [
      "The bell (top right) badges unread events — new bookings, payments, quote responses.",
      "This page is the full archive; open any row to jump to the thing itself.",
      "Notification preferences let you mute kinds you don't need.",
    ],
  },
  {
    id: "support",
    title: "Support widget",
    persona: "staff",
    route: "/staff",
    capture: { waitFor: "h1" },
    stepper: [
      { caption: "The Support launcher lives next to the bell on every staff page." },
      { caption: "Ask the assistant anything — it answers from the manual and your garage's own settings." },
      { caption: "Still stuck? Raise a ticket — context (page, branch, role, optional screenshot) attaches automatically." },
    ],
    video: { caption: "Watch: asking the assistant a question, then raising a ticket — 30 seconds." },
    purpose: "Help without leaving the page: an assistant that knows the product, and tickets to the AI Garage team.",
    steps: [
      "Open Support (life-ring, top right). Ask in plain English — it answers from this manual and from your own garage's configuration, respecting your role.",
      "'Tickets · n' shows your organisation's open tickets; the red badge means the team replied.",
      "Raise a ticket for bugs, questions or feature requests; replies land here and by email.",
    ],
  },
  {
    id: "settings",
    title: "Settings",
    persona: "staff",
    route: "/staff/settings",
    roles: "Owner · Admin",
    purpose: "Your garage's details, opening hours, branches, payments and connections.",
    steps: [
      "Business: logo, brand colour and contact details.",
      "Booking: opening hours for each day, one-off special days (bank holidays), and the booking form for your own website.",
      "Branches: add branches and choose the main one. On a new branch that isn't live yet, the owner can press Guided setup: a short chat that sets the branch's address, opening hours, bays, MOT arrangement and team, and can copy the price list from another branch.",
      "Integrations: connect your accounting package (Xero, QuickBooks or Sage), and check the Making Tax Digital card.",
      "Payments & Quotes: connect Stripe for card payments, and set VAT, labour rates, the quote deposit (and the smallest quote it applies to), quote validity and quote reminders.",
      "Compliance: SERMI, electric vehicle training, and downloads of your data.",
      "Security & Legal: passkeys, team roles and the Data Processing Agreement.",
    ],
    notes: ["Some actions (managing the team, GDPR) stay locked to owner/admin even when other permissions are granted."],
    troubleshooting: [
      { problem: "Changed opening hours but old bookings look wrong", fix: "Hour changes affect future availability only — existing bookings keep their slot. Move them by hand if needed." },
      { problem: "Card payments say 'not yet'", fix: "Stripe onboarding isn't finished — go to Settings → Payments & Quotes, press Continue Stripe setup and finish the steps." },
    ],
  },
  {
    id: "billing",
    title: "Your AI Garage subscription",
    persona: "staff",
    route: "/staff/settings/billing",
    roles: "Owner · Admin",
    purpose: "The garage's own subscription to AI Garage — tier, invoices, payment method.",
    steps: [
      "See your current tier and what it includes; upgrade or downgrade takes effect next period.",
      "'AI this month' shows how much of your plan's monthly AI the garage has used. At the limit the AI tools pause until the 1st, and everything else carries on.",
      "Buy more AI at any time, on any plan, under 'AI this month'. It's a one-off card payment: your monthly allowance is used first, and what you buy doesn't expire. On Growth you can also buy more AI receptionist conversations.",
      "Update the payment card and download AI Garage's invoices to you (separate from your customers' invoices).",
    ],
  },
  {
    id: "staff-members",
    title: "Team & roles",
    persona: "staff",
    route: "/staff/staff-members",
    roles: "Owner · Admin",
    purpose: "Invite teammates and control what each can see and do.",
    steps: [
      "Invite staff by email and set an org role (owner, admin, accountant) or a per-branch role.",
      "Grant permissions by group — operational, financial, quotes, catalogue, sensitive, MOT.",
      "'Add a branch' gives an existing member another branch.",
      "Flag MOT testers / QC reviewers and EV (SERMI) certification where relevant.",
    ],
    notes: ["Accountant is an org-wide, finance-read-only role — handy for a bookkeeper who shouldn't touch operations."],
    troubleshooting: [
      { problem: "A teammate can't see a page", fix: "Check their permission groups here — pages they lack access to are hidden from their navigation entirely." },
    ],
  },
  {
    id: "team-roles",
    title: "Team roles",
    persona: "staff",
    route: "/staff/settings/team-roles",
    roles: "Owner · Admin",
    purpose: "Reusable permission bundles so new starters get the right access in one click.",
    steps: [
      "Define a template (e.g. 'Service advisor') with its permission groups.",
      "Apply it when inviting or editing a team member; tweak individual permissions after if needed.",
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
      "When the check is complete, write what the customer will read for each finding, or press 'Write with AI' to turn your notes into plain wording with a suggested repair and price. You can change every word. Then press 'Quote the red & amber items' to choose the findings, set each price and create a draft quote.",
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
    roles: "Quotes permission to action",
    purpose: "Every repair a customer declined or was advised of but never booked — with its value.",
    steps: [
      "The open pipeline shows each item with price, urgency and age; the tiles up top total what's outstanding and what came back this month.",
      "On Pro and above, the automated follow-up (Automations → Deferred work follow-ups) chases each item at 14 and 30 days with a booking link, if the customer has agreed to marketing messages.",
      "When the customer books, the item flips to recovered and counts as recovered revenue; dead items can be dismissed with a reason.",
    ],
    notes: ["Items are created automatically — from declined quote lines and from health-check advisories that never became a quote. Nothing needs manual entry."],
  },
  {
    id: "tyre-care",
    title: "Tyre care",
    persona: "staff",
    route: "/staff/tyre-care",
    noShot: true,
    roles: "Reminders permission",
    purpose: "Rotation and alignment suggestions raised overnight, each with its evidence. Nothing reaches a customer until a person approves it.",
    prose: [
      "Every night, tyre care checks the vehicles of customers whose home branch is this one, and works out whether a tyre rotation or a wheel alignment check is genuinely due. It works from the car's estimated mileage (built from MOT tests, jobs, tyre checks and imported history), tread depths from tyre checks, MOT advisories about uneven wear, and recent steering or suspension work. Anything due is added to the Tyre care queue with the reason written out in plain English. Nothing is sent automatically.",
      "Each item is labelled 'Measured evidence' (a tread reading, an advisory or recent work) or 'Mileage estimate' (estimated miles since the last rotation only). Measured items are listed first. Chips on the row show what needs attention. 'Wheel setup not confirmed' means a rotation can't be sent until someone confirms the car has a standard setup on its vehicle page, because staggered or directional tyres can't be swapped front to back. 'MOT due in N days' suggests raising it at the MOT instead. A grey note means the customer was contacted recently.",
      "Review & send opens the message, pre-filled with plain wording that states the evidence. Edit it freely, or polish it with the AI assist menu. Tick email, SMS or both. A channel can only be ticked if the customer has agreed to marketing on it and has an email address or mobile number. A Book it in button (with the service already chosen), your branch details and an unsubscribe link are added automatically.",
      "If something doesn't look right, dismiss it and pick a reason: Wait for MOT, Already done elsewhere, Customer not interested, or Evidence looks wrong. Those reasons are how the thresholds get tuned. A dismissed item stays quiet for 90 days, and so does a car that has just been messaged or booked.",
      "The tabs follow each item through: To review, Sent, Booked (the customer booked through the link), Dismissed, and No longer due (the evidence stopped holding, for example because the work was recorded). Results → covers the last 90 days: how many sent messages led to a booking, paid revenue from those bookings, the dismissal rate with the top reasons, unsubscribes, and how much of the fleet has enough readings for an estimate.",
    ],
    notes: [
      "Balancing is never messaged to customers, because the signal is too weak. When it's due, the job page shows a 'Worth checking while it's in' prompt for the technician instead.",
      "Contact limits: a customer who had any automated message (an MOT, service or tax reminder, a follow-up or another tyre-care message) in the last 30 days can't be sent one, and nobody gets more than 6 tyre-care messages a year. The queue shows this before you open the message.",
      "The nightly check is switched on per branch in Automations → Tyre-care recommendations. Staff with the Automations permission can change the rotation and balance intervals there (default 6,000 and 12,000 miles, org-wide). Electric and hybrid cars automatically use a shorter interval.",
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
    roles: "Invoice permission",
    capture: { clickToDetail: "a[href*='/staff/customers/']:not([href$='/import']):not([href$='/new'])" },
    purpose: "Account customers: payment terms, credit limits, one monthly invoice and statements.",
    steps: [
      "On the customer page, turn on Trade account and set payment terms and an optional credit limit. The live balance (invoiced + unbilled work) shows alongside.",
      "With consolidated billing on, completed jobs accrue unbilled and 'Raise consolidated invoice' turns a month's work into one invoice — one line per job, registration on each line. Run all account customers at once from Invoices → month end.",
      "Record part-payments as they arrive; they spread across open invoices oldest-first, and overpayments sit as credit.",
      "Statements (print or email) show the period's invoices and payments with a running balance and aged totals. Overdue account customers get one grouped reminder, not one per invoice.",
    ],
    notes: [
      "Over the credit limit? New bookings warn (or block, per your setting in the org's credit control mode).",
      "Fleet contacts see their balance, open invoices and statement in the customer portal under 'Your account'.",
    ],
  },
  {
    id: "profitability",
    title: "Job profitability",
    persona: "staff",
    route: "",
    noShot: true,
    roles: "Owner · Admin · Accountant",
    purpose: "Gross profit on every job, on the dashboard, and in the weekly digest.",
    prose: [
      "Set your labour cost rate once (Settings → Payments & Quotes → Labour rates) and give parts a unit cost as you add them — stock items carry their cost automatically. Every job then shows a margin strip: parts cost, labour cost at your rate, and gross profit.",
      "Reports adds the month's gross profit, margin percentage and your effective labour rate (invoiced ÷ hours clocked). The dashboard's finance tiles carry the same numbers, and the weekly digest includes a short AI note on what's dragging margin — with the one action worth taking.",
      "Part lines with no cost are counted and flagged rather than guessed — the reports tell you how many lines are missing costs so the numbers earn trust gradually.",
    ],
  },
  {
    id: "website",
    title: "Your garage website",
    persona: "staff",
    route: "/staff/settings?tab=website",
    roles: "Owner · Admin",
    capture: { waitFor: "text=Your garage website" },
    purpose: "A fast one-page marketing site at your booking address — built from what's already in AI Garage.",
    steps: [
      "Settings → Website. Everything comes from data you already maintain: services with from-prices, live opening hours (special days included), branches with directions/call/WhatsApp, your Google reviews link.",
      "'Write it for me' drafts the strapline and about text from your AI setup answers — edit anything, nothing publishes itself.",
      "Add up to 8 workshop photos, toggle sections on or off, and Publish. Unpublishing brings the simple welcome page back.",
      "The page is built for Google: per-branch pages, structured data and a sitemap — the things that get a garage onto the map pack.",
    ],
    notes: ["Search engines only see the site while it's published. The booking page itself works either way."],
  },
  {
    id: "setup-checklist",
    title: "Getting set up (the checklist)",
    persona: "staff",
    route: "/staff",
    roles: "Owner · Admin",
    capture: { waitFor: "text=Getting set up" },
    purpose: "A self-completing checklist from signup to first invoice.",
    steps: [
      "Each step is derived from real data — add your services and the services step ticks itself. Nothing is manually checked off.",
      "Every step has a deep link to the right screen and an 'Ask AI' shortcut that opens the support assistant primed with that step's how-to.",
      "When your booking page is ready, copy the link straight from the card and put it on Facebook and your Google Business Profile.",
      "The card disappears at 100% (or dismiss it for the whole organisation once you're settled).",
    ],
    notes: ["Brand-new with no customers yet? 'Explore with sample data' loads a clearly-badged demo dataset — customers, a week of bookings, jobs and an invoice — and one click wipes it all. Sample rows never email anyone and never count as real activity."],
  },
  {
    id: "go-live",
    title: "Prelive and going live",
    persona: "staff",
    route: "/staff/go-live",
    roles: "Owner",
    capture: { waitFor: "text=Go live" },
    purpose: "Set the branch up on your real data without a single message reaching a customer, then release it on your terms.",
    steps: [
      "A new branch isn't live yet, which we call prelive. Import your customers, load your history, raise practice jobs — nothing automatic goes out. A blue strip across the top says so, and the branch shows a 'Not live' label in the branch switcher.",
      "Held while prelive: MOT, service and tax reminders, booking confirmations, overdue invoice chasers, feedback requests, deferred-work follow-ups and quote reminders.",
      "Still sent: anything you press send on yourself (a quote, an invoice, a campaign), plus the weekly owner digest, password resets and staff invites — so you can test as you go.",
      "This screen lists exactly what is waiting, grouped by type with examples, so you see the first day's post before you commit to it.",
      "Messages on your first day — a limit for the 24 hours after you go live. Anything over it isn't dropped; it goes on the next run, so a big import drains over a few days instead of landing at once.",
      "Invoices that were already overdue before you went live are never chased automatically. Tick the box if you do want them chased.",
      "Press Go live when you're happy. Only the account owner can, and it can't be undone from here — afterwards, switch individual automations off in Automations instead.",
    ],
    notes: [
      "Prelive is per branch, so opening a second site never disturbs the first one's customers.",
      "Nothing is lost by waiting: what's held is recorded, not discarded, and the counts on this screen are what the next scheduled run will actually do.",
    ],
    troubleshooting: [
      {
        problem: "Nothing is listed as waiting.",
        fix: "The scheduled runs check about once a day. If you've just imported, give it until tomorrow — or there may simply be no vehicle due a reminder yet.",
      },
      {
        problem: "I turned an automation on but nothing sends.",
        fix: "Prelive overrides every toggle on the Automations page. Your settings are kept and take effect the moment you go live. Automations marked Needs Pro don't run on the Starter plan.",
      },
      {
        problem: "There's no Go live button.",
        fix: "Only the account owner can take a branch live. Ask them, or have them make you an owner.",
      },
      {
        problem: "We went live and customers got fewer messages than expected on day one.",
        fix: "That's the first-day limit doing its job — the rest go out on the following runs. Raise or clear the limit on this screen.",
      },
    ],
  },
  {
    id: "csat-pulse",
    title: "The post-service pulse",
    persona: "staff",
    route: "",
    noShot: true,
    purpose: "One-tap satisfaction after every job, with unhappy customers intercepted.",
    prose: [
      "After each completed job the customer gets a one-tap 'How was it?' by email, SMS or WhatsApp. Happy scores are pointed at your Google review link; unhappy ones are intercepted — they come to you as a message first, before anything public.",
      "The dashboard's CSAT tile shows the rolling 90-day score and reply rate, and each customer's record shows their individual responses. Customers are never asked more than once every 30 days.",
    ],
  },
  {
    id: "whats-new",
    title: "What's new",
    persona: "staff",
    route: "/staff/whats-new",
    purpose: "Release notes, in plain English, inside the app.",
    steps: [
      "New releases pop up once per browser and show a NEW pill in the navigation for two weeks.",
      "Each entry says what changed and what it means for your day — no version numbers to decode.",
    ],
  },
  {
    id: "account",
    title: "My account",
    persona: "staff",
    route: "/staff/account",
    purpose: "Your own sign-in security: password, passkeys, two-step sign-in.",
    steps: [
      "Change your password, or add a passkey (Face ID / fingerprint / security key) for faster, phishing-resistant sign-in.",
      "If your garage requires two-step sign-in, set it up here.",
    ],
  },
  {
    id: "audit-log",
    title: "Audit log",
    persona: "staff",
    route: "/staff/audit-log",
    roles: "Owner · Admin (or audit permission)",
    purpose: "An append-only trail of staff actions for GDPR and finance compliance.",
    steps: [
      "Filter by action group (GDPR, financial, quotes, integrations, auth), actor or action.",
      "Each row records who did what, when, and from where.",
    ],
  },
];

const staffFaq: Faq[] = [
  { q: "Why was I signed out?", a: "Staff sessions end 12 hours after sign-in, full stop — it's a security measure. Sign back in and your work is where you left it." },
  { q: "A page my colleague has is missing for me — why?", a: "Permissions. Pages you can't access are hidden from navigation. An owner/admin can grant the permission group on the Team page." },
  { q: "Customer says they didn't get an email — where do I look?", a: "Open the thing you sent (booking, quote, invoice) and re-send it; check the email address on the customer record; ask them to check spam. Reminder history on the customer shows delivery status for reminders." },
  { q: "How do I close early on a bank holiday?", a: "Settings → Booking → add a special day for that date (closed, or custom hours). It beats the weekly pattern for that day and the booking widget respects it immediately." },
  { q: "Where do refunds happen?", a: "On the invoice. Refunds are issued from your own Stripe account; a credit note records the paperwork and it all lands in the audit log." },
  { q: "What's the difference between Reminders and Campaigns?", a: "Reminders are per-vehicle service messages (MOT/service due) and send regardless of marketing consent. Campaigns are marketing to many customers at once and only go to customers who've opted in." },
  { q: "Where do I ask for a new feature?", a: "The Support widget (life-ring, top right) → raise a ticket → type 'Feature request'. Ones the team adopts show as 'planned' on your ticket." },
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
