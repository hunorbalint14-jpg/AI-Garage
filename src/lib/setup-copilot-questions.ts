// Setup copilot: the fixed questions it asks with tappable answers.
//
// Owners answer setup questions more accurately when they pick from specific,
// mutually exclusive choices than when they describe things in their own words
// ("8 till 6", "we do most stuff"), and the answers map straight onto settings.
// So the model doesn't write the choices: it picks a question from this bank by
// id, and the wording, choices and help text come from here. The choices for
// the AI profile reuse the onboarding form's option sets, so both routes record
// the same values. Every question can still be answered in free text, and
// "Not sure" choices come with help on how to find out, so nobody is pushed
// into guessing an answer that prints on an invoice.
//
// Pure module: the chat renders these and the server turns them into tool text.

import {
  AMENITY_OPTIONS,
  BOOKING_PREFERENCE_OPTIONS,
  DIAGNOSTIC_OPTIONS,
  SERVICE_OPTIONS,
  SPECIALISM_OPTIONS,
  TONE_OPTIONS,
} from "@/lib/ai-profile-shared";

export type QuestionMode = "single" | "multi";

export type QuestionChoice = {
  label: string;
  /** What the model should do with this choice. Not shown to the owner. */
  meaning?: string;
};

export type SetupQuestion = {
  id: string;
  prompt: string;
  mode: QuestionMode;
  choices: QuestionChoice[];
  /** Shown under the choices, e.g. where to find a VAT number. */
  help?: string;
  /** Placeholder for the free-text box while this question is open. */
  otherPlaceholder?: string;
};

const NONE_OF_THESE = "None of these";

const plain = (labels: readonly string[]): QuestionChoice[] => labels.map((label) => ({ label }));

const BANK = {
  business_structure: {
    prompt: "How is the business set up?",
    mode: "single",
    choices: [
      { label: "Sole trader", meaning: "business_structure sole_trader" },
      { label: "Partnership", meaning: "business_structure partnership; not on Companies House, so don't ask company_name" },
      { label: "Limited liability partnership (LLP)", meaning: "business_structure partnership; registered at Companies House, so look it up like a limited company" },
      { label: "Limited company (Ltd)", meaning: "business_structure limited_company" },
      { label: "Not sure", meaning: "do not record; explain how to check and move on to VAT" },
    ],
    help: "A limited company has Ltd at the end of its name, and an LLP has LLP. Both are listed on Companies House. If you file a Self Assessment return for the garage's profits, you're a sole trader or partnership.",
  },
  company_name: {
    prompt: "What's the company's registered name?",
    mode: "single",
    choices: [{ label: "Skip this", meaning: "don't look the company up; move on to VAT" }],
    help: "Type it as it appears on Companies House, or your company number. I'll look it up and fill in the registered details for you to check.",
    otherPlaceholder: "e.g. Oakfield Motors Ltd, or 01234567",
  },
  vat_status: {
    prompt: "Is the business VAT registered?",
    mode: "single",
    choices: [
      { label: "Yes, and I have the number", meaning: "ask for the number next, in free text" },
      { label: "Yes, but not to hand", meaning: "record vat_registered true with vat_number null; say it can be added in Settings" },
      { label: "No", meaning: "record vat_registered false" },
      { label: "Not sure", meaning: "do not record VAT; explain how to check and move on" },
    ],
    help: "Registration is required once taxable turnover passes £90,000 in any 12 months. If you're registered, your number is on your VAT certificate and in your HMRC business tax account: GB followed by 9 digits.",
  },
  vat_number: {
    prompt: "What's your VAT number?",
    mode: "single",
    choices: [{ label: "I'll add it later", meaning: "record vat_registered true with vat_number null" }],
    help: "Type it below exactly as it appears on your VAT certificate, e.g. GB123456789. It prints on every invoice, so you'll check it before it's saved.",
    otherPlaceholder: "GB123456789",
  },
  opening_hours: {
    prompt: "Which is closest to your usual opening hours?",
    mode: "single",
    choices: [
      { label: "Mon–Fri 8:00–17:30", meaning: "monday to friday 08:00-17:30; saturday and sunday closed" },
      { label: "Mon–Fri 8:00–18:00, Sat 8:00–12:00", meaning: "monday to friday 08:00-18:00; saturday 08:00-12:00; sunday closed" },
      { label: "Mon–Fri 8:30–17:30, Sat 9:00–13:00", meaning: "monday to friday 08:30-17:30; saturday 09:00-13:00; sunday closed" },
      { label: "Mon–Sat 8:00–17:30", meaning: "monday to saturday 08:00-17:30; sunday closed" },
      { label: "Something else", meaning: "ask them to type their hours, day by day" },
    ],
    help: "Pick the closest and you can adjust any day afterwards, or type your hours, e.g. Mon–Thu 8–6, Fri 8–4, Sat closed.",
    otherPlaceholder: "e.g. Mon–Thu 8–6, Fri 8–4, Sat closed",
  },
  bay_count: {
    prompt: "How many workshop bays or ramps do you have?",
    mode: "single",
    choices: [
      { label: "1" },
      { label: "2" },
      { label: "3" },
      { label: "4" },
      { label: "5" },
      { label: "6 or more", meaning: "ask for the exact number in free text" },
    ],
    help: "Count every space a car can be worked on at once, including an MOT bay. This sets how many jobs the diary can book side by side.",
    otherPlaceholder: "Exact number, or names like Ramp 1, MOT bay",
  },
  mot: {
    prompt: "Do you do MOTs?",
    mode: "single",
    choices: [
      { label: "Yes, we test here", meaning: "set_mot_arrangement mot_subcontracted false" },
      { label: "Yes, we take them to another test centre", meaning: "set_mot_arrangement mot_subcontracted true" },
      { label: "No, we don't offer MOTs", meaning: "do not call set_mot_arrangement; add MOTs to doesNotDo with update_ai_profile" },
    ],
    help: "Testing here means you're an approved MOT test centre with your own tester.",
  },
  specialisms: {
    prompt: "What does the garage specialise in? Pick all that apply.",
    mode: "multi",
    choices: plain(SPECIALISM_OPTIONS),
    help: "If you pick Marque specialist, tell me which makes.",
    otherPlaceholder: "Anything else, or the makes you specialise in",
  },
  services: {
    prompt: "Which of these jobs do you take on? Pick all that apply.",
    mode: "multi",
    choices: plain(SERVICE_OPTIONS),
    otherPlaceholder: "Anything else you do",
  },
  does_not_do: {
    prompt: "Is there any work you turn away?",
    mode: "multi",
    choices: [
      ...plain(["Bodywork & paint", "Tyres", "Air-con", "EV / hybrid high-voltage work", "Commercial vehicles", "Motorbikes"]),
      { label: "Nothing in particular", meaning: "record nothing" },
    ],
    help: "The AI receptionist uses this to say no politely instead of booking work you can't do.",
    otherPlaceholder: "Anything else you don't do",
  },
  price_list: {
    prompt: "Shall we start your price list now?",
    mode: "single",
    choices: [
      { label: "Yes, let's do it", meaning: "if VAT registered ask prices_include_vat, then call propose_services" },
      { label: "Later, in Settings", meaning: "skip the price list; it stays on the setup checklist" },
    ],
    help: "I'll list the jobs you said you do with typical times. You type your prices on the card before anything is saved, and leave a price blank for work you quote per job.",
  },
  prices_include_vat: {
    prompt: "Do the prices you quote customers include VAT?",
    mode: "single",
    choices: [
      { label: "Yes, VAT included", meaning: "prices_include_vat true" },
      { label: "No, VAT added on top", meaning: "prices_include_vat false" },
    ],
    help: "Most garages quote private customers prices that include VAT. MOT fees never carry VAT either way.",
  },
  labour_rate: {
    prompt: "What do you charge customers for an hour of labour?",
    mode: "single",
    choices: [{ label: "Not sure yet", meaning: "do not record a labour rate; say it can be set in Settings → Payments & Quotes" }],
    help: "Type your hourly rate, before VAT if you're VAT registered. It fills in new labour lines on quotes, and you can change it on any job.",
    otherPlaceholder: "e.g. 65",
  },
  parts_markup: {
    prompt: "How do you usually price parts?",
    mode: "single",
    choices: [
      { label: "Cost + 30%", meaning: "parts_markup_pct 30" },
      { label: "Cost + 50%", meaning: "parts_markup_pct 50" },
      { label: "Cost + 75%", meaning: "parts_markup_pct 75" },
      { label: "Cost + 100%", meaning: "parts_markup_pct 100" },
      { label: "Something else", meaning: "ask them to type their markup as a percent" },
      { label: "Not sure", meaning: "do not record a markup; the default of cost + 75% stays" },
    ],
    help: "The markup on what your supplier charges you. With cost + 50%, a £40 part sells for £60 before VAT. It guides the parts prices the AI suggests on quotes; you can set different markups by part price later in Settings.",
    otherPlaceholder: "e.g. 60%",
  },
  quote_deposit: {
    prompt: "Do you take a deposit when a customer accepts a quote online?",
    mode: "single",
    choices: [
      { label: "No deposit", meaning: "deposit_pct 0; skip quote_deposit_from" },
      { label: "10%", meaning: "deposit_pct 10" },
      { label: "20%", meaning: "deposit_pct 20" },
      { label: "25%", meaning: "deposit_pct 25" },
      { label: "50%", meaning: "deposit_pct 50" },
      { label: "Something else", meaning: "ask them to type the percent" },
      { label: "Not sure", meaning: "do not record a deposit" },
    ],
    help: "Customers pay it by card when they approve a quote online, before the work goes ahead. It only works once card payments through Stripe are set up.",
    otherPlaceholder: "e.g. 15%",
  },
  quote_deposit_from: {
    prompt: "Which quotes should need a deposit?",
    mode: "single",
    choices: [
      { label: "Every quote", meaning: "leave deposit_min_quote out" },
      { label: "£250 or more", meaning: "deposit_min_quote 250" },
      { label: "£500 or more", meaning: "deposit_min_quote 500" },
      { label: "£1,000 or more", meaning: "deposit_min_quote 1000" },
    ],
    help: "The total including VAT. Smaller quotes can be accepted without paying anything up front. For a different amount, type it below.",
    otherPlaceholder: "e.g. 300",
  },
  no_show_fee: {
    prompt: "Do you charge a fee when someone misses a booking?",
    mode: "single",
    choices: [
      { label: "No fee", meaning: "no_show_fee 0" },
      { label: "Yes, I'll type the amount", meaning: "ask them to type the fee in pounds, up to £100" },
      { label: "Not sure", meaning: "do not record a fee" },
    ],
    help: "With a fee set, customers who book online are asked to save a card. Nothing is charged unless you choose to charge it after a no-show. It needs card payments through Stripe, and can be up to £100.",
    otherPlaceholder: "e.g. 25",
  },
  quote_validity: {
    prompt: "How long should a quote stay valid?",
    mode: "single",
    choices: [
      { label: "7 days", meaning: "quote_validity_days 7" },
      { label: "14 days", meaning: "quote_validity_days 14" },
      { label: "30 days", meaning: "quote_validity_days 30" },
      { label: "60 days", meaning: "quote_validity_days 60" },
      { label: "Not sure", meaning: "do not record; quotes stay valid for 30 days" },
    ],
    help: "After this a customer can't accept the quote online, which protects you when parts prices change.",
  },
  other_branches: {
    prompt: "Do you run any other sites under this business?",
    mode: "single",
    choices: [
      { label: "Just this one", meaning: "nothing to record" },
      { label: "Yes, I have more sites", meaning: "ask them to type each site's name, and address if handy, in free text; then propose_branches" },
      { label: "Not yet", meaning: "nothing to record; they can add sites later in Settings > Branches" },
    ],
    help: "Each site gets its own hours, bays, team and booking page, and sends no automatic messages until you take it live. Your plan decides how many sites are included.",
  },
  team: {
    prompt: "Who else will use AI Garage?",
    mode: "single",
    choices: [
      { label: "Just me for now", meaning: "nothing to record" },
      { label: "I'll add people now", meaning: "ask them to type each person's name, email and job in free text; then draft_team_invites" },
      { label: "Later", meaning: "nothing to record; they can invite people from the Team page" },
    ],
    help: "Each person gets an email to set their own password, and their role decides what they can see. Nothing is sent until you press Send on each invite.",
  },
  card_payments: {
    prompt: "Do you want customers to be able to pay by card online?",
    mode: "single",
    choices: [
      { label: "Yes, set it up now", meaning: "offer_handoff target stripe" },
      { label: "Later", meaning: "nothing to record; it's on the setup checklist" },
      { label: "No", meaning: "nothing to record" },
    ],
    help: "Payments go through Stripe, straight to your bank. Paying invoices online, deposits and no-show fees all need it. Stripe checks your ID and bank details, so that part is yours to do.",
  },
  logo: {
    prompt: "Do you have a logo to add?",
    mode: "single",
    choices: [
      { label: "Yes, I'll upload it", meaning: "offer_handoff target logo" },
      { label: "Later", meaning: "nothing to record" },
      { label: "I don't have one", meaning: "nothing to record; the garage name is shown instead" },
    ],
    help: "It goes on your booking page, emails, quotes and invoices.",
  },
  customer_import: {
    prompt: "Do you have customers in another system to bring over?",
    mode: "single",
    choices: [
      { label: "Yes, import them now", meaning: "offer_handoff target import" },
      { label: "Later", meaning: "nothing to record" },
      { label: "No, starting fresh", meaning: "nothing to record" },
    ],
    help: "Most garage systems can export a spreadsheet (CSV or Excel). You see a preview before anything is saved, and nobody is messaged until you go live.",
  },
  accounting_software: {
    prompt: "Which accounting software do you use?",
    mode: "single",
    choices: [
      { label: "Xero", meaning: "offer_handoff target accounting, provider xero" },
      { label: "QuickBooks", meaning: "offer_handoff target accounting, provider quickbooks" },
      { label: "Sage", meaning: "offer_handoff target accounting, provider sage" },
      { label: "None of these", meaning: "nothing to record" },
      { label: "Later", meaning: "nothing to record; it's in Settings > Integrations" },
    ],
    help: "Connecting it sends your invoices and payments across, so you don't type them in twice.",
  },
  extra_questions: {
    prompt: "That's the essentials done. Got a minute for a few extra questions?",
    mode: "single",
    choices: [
      { label: "Yes, go ahead", meaning: "ask diagnostics, amenities, lead_time and parts_policy, one at a time" },
      { label: "No, finish here", meaning: "skip them; they can be added later in Settings > Business, under What the AI knows about your garage" },
    ],
    help: "Up to four quick taps: your diagnostic kit, what you offer while customers wait, how soon you can fit jobs in, and customers' own parts. The AI uses them to answer customers properly.",
  },
  diagnostics: {
    prompt: "Which of these can you do in-house?",
    mode: "multi",
    choices: [...plain(DIAGNOSTIC_OPTIONS), { label: NONE_OF_THESE, meaning: "record an empty list" }],
  },
  amenities: {
    prompt: "What do you offer customers while their car is in?",
    mode: "multi",
    choices: [...plain(AMENITY_OPTIONS), { label: NONE_OF_THESE, meaning: "record an empty list" }],
  },
  lead_time: {
    prompt: "How soon can you usually fit in a new job?",
    mode: "single",
    choices: plain(["Same or next day", "Within 2–3 days", "Within a week", "More than a week"]),
    help: "A typical week, not your quietest. The AI quotes this when customers ask.",
  },
  parts_policy: {
    prompt: "Do you fit parts that customers bring in?",
    mode: "single",
    choices: plain(["No, we supply all parts", "Yes, without a warranty on the part", "Case by case"]),
  },
  tone: {
    prompt: "How should messages to your customers sound?",
    mode: "single",
    choices: plain(TONE_OPTIONS),
  },
  booking_preference: {
    prompt: "How would you like new customers to book?",
    mode: "single",
    choices: plain(BOOKING_PREFERENCE_OPTIONS),
  },

  // Asked when setting up a branch added later. {main} is another branch of the
  // same business and {branch} the new one; fillQuestion puts the names in.
  branch_address: {
    prompt: "What's the address of {branch}?",
    mode: "single",
    choices: [{ label: "I'll add it later", meaning: "nothing to record; they can add it in Settings > Branches" }],
    help: "It goes on booking confirmations, reminders and invoices, so customers know which branch to go to.",
    otherPlaceholder: "e.g. 12 High Street, Leeds LS1 4AB",
  },
  branch_hours: {
    prompt: "When is {branch} open?",
    mode: "single",
    choices: [
      { label: "Same as {main}", meaning: "set_opening_hours with {main}'s hours from get_setup_state" },
      { label: "Different hours", meaning: "ask opening_hours" },
    ],
    help: "Or type the hours, e.g. Mon–Thu 8–6, Fri 8–4, Sat closed.",
    otherPlaceholder: "e.g. Mon–Thu 8–6, Fri 8–4, Sat closed",
  },
  branch_mot: {
    prompt: "What about MOTs at {branch}?",
    mode: "single",
    choices: [
      { label: "We test them here", meaning: "set_mot_arrangement mot_subcontracted false" },
      { label: "We take them somewhere else", meaning: "set_mot_arrangement mot_subcontracted true" },
      { label: "No MOTs at this branch", meaning: "do not call set_mot_arrangement; leave MOT tests off this branch's price list" },
    ],
    help: "Testing here means this site is itself an approved MOT test centre. If cars go to your other branch for the test, pick the second one.",
  },
  branch_price_list: {
    prompt: "What price list should {branch} start with?",
    mode: "single",
    choices: [
      { label: "Copy it from {main}", meaning: "copy_price_list with branch_name {main}" },
      { label: "Start a new one", meaning: "ask the services question, then prices_include_vat if VAT registered, then propose_services" },
      { label: "Later", meaning: "skip it; customers can't book this branch online until it has services" },
    ],
    help: "Each branch has its own price list. You check every price before it's saved, and changing one branch later doesn't change the other.",
  },
  branch_team: {
    prompt: "Who will work at {branch}?",
    mode: "single",
    choices: [
      { label: "I'll add people now", meaning: "ask them to type each person's name, email and job in free text; then draft_team_invites" },
      { label: "Just the owner and admins", meaning: "nothing to record; they can already work in every branch" },
      { label: "Later", meaning: "nothing to record; they can add people from the Team page" },
    ],
    help: "Owners and admins can already work in every branch. Everyone else needs adding here, even if they're on the team at another branch.",
  },
} satisfies Record<string, Omit<SetupQuestion, "id"> & { mode: QuestionMode }>;

export type QuestionId = keyof typeof BANK;
export const QUESTION_IDS = Object.keys(BANK) as QuestionId[];

/** What the guided chat for a later branch asks: only things each branch has of its own. */
export const BRANCH_QUESTION_IDS: QuestionId[] = [
  "branch_address", "branch_hours", "opening_hours", "bay_count", "branch_mot",
  "branch_price_list", "services", "prices_include_vat", "branch_team",
];
/** What first-login setup asks. */
export const SETUP_QUESTION_IDS = QUESTION_IDS.filter((id) => !id.startsWith("branch_"));

export function getQuestion(id: string): SetupQuestion | null {
  if (!Object.hasOwn(BANK, id)) return null;
  return { id, ...(BANK[id as QuestionId] as Omit<SetupQuestion, "id">) };
}

/** Put the branch names into a question from the bank. */
export function fillQuestion(q: SetupQuestion, names: { main: string; branch: string }): SetupQuestion {
  const fill = (t: string) => t.replaceAll("{main}", () => names.main).replaceAll("{branch}", () => names.branch);
  return {
    ...q,
    prompt: fill(q.prompt),
    choices: q.choices.map((c) => ({ label: fill(c.label), ...(c.meaning ? { meaning: fill(c.meaning) } : {}) })),
  };
}

/** For a follow-up the bank doesn't cover, e.g. "Which day do you close early?". */
export function customQuestion(input: unknown): { error: string } | { question: SetupQuestion } {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const prompt = typeof r.prompt === "string" ? r.prompt.trim().slice(0, 200) : "";
  const mode: QuestionMode = r.mode === "multi" ? "multi" : "single";
  const raw = Array.isArray(r.choices) ? r.choices : [];
  const labels = [...new Set(raw.filter((c): c is string => typeof c === "string").map((c) => c.trim().slice(0, 60)).filter(Boolean))];
  if (!prompt) return { error: "A custom question needs a prompt." };
  if (labels.length < 2 || labels.length > 6) return { error: "A custom question needs 2 to 6 distinct choices." };
  return { question: { id: "custom", prompt, mode, choices: plain(labels) } };
}

/** What the model hears after asking: the exact choices and what each means. */
export function questionAsToolText(q: SetupQuestion): string {
  const choices = q.choices.map((c) => `"${c.label}"${c.meaning ? ` (${c.meaning})` : ""}`).join("; ");
  return `Shown to the owner as ${q.mode === "multi" ? "a pick-all-that-apply list" : "a single choice"}: "${q.prompt}" Choices: ${choices}. They can also type an answer. Stop here and wait for their reply.`;
}

/** The text sent as the owner's message when they tap choices. */
export function answerText(q: Pick<SetupQuestion, "mode">, picked: string[]): string {
  return q.mode === "multi" ? picked.join(", ") : (picked[0] ?? "");
}
