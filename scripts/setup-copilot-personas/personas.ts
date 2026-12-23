// Garage owners the persona run plays against the setup copilot. Each brief is
// what the simulated owner knows; `expect` is checked against the database
// after the run. Company names are looked up on the public Companies House
// register when COMPANIES_HOUSE_API_KEY is set.

export type Persona = {
  key: string;
  garageName: string;
  ownerName: string;
  plan: "starter" | "pro";
  brief: string;
  /** Start from a garage that's already trading, setting up a second branch with this name. */
  laterBranch?: string;
  expect: {
    /** Text the saved branch address must contain. */
    address?: string;
    /** Weekdays with hours, 0 = Sunday, in order. */
    openDays?: number[];
    /** The branch's whole price list. */
    prices?: Record<string, number | null>;
    vatRegistered?: boolean;
    businessStructure?: string;
    companyLookup?: boolean;
    /** Expected locations.mot_subcontracted; omit when MOTs aren't offered. */
    motSubcontracted?: boolean;
    bays?: number;
    servicesAtLeast?: number;
    labourRate?: number | null;
    /** organizations.quote_deposit_pct and quote_deposit_min_total (null = every quote). */
    deposit?: { pct: number; minTotal: number | null };
    /** Question ids that must have been asked, and ones that must not. */
    asked?: string[];
    notAsked?: string[];
    /** AI profile fields that must have an answer. */
    profileFields?: string[];
    branchesCard?: boolean;
    invitesCard?: boolean;
    handoffs?: string[];
  };
};

export const PERSONAS: Persona[] = [
  {
    key: "ltd-mot-centre",
    garageName: "Halewood Motors",
    ownerName: "Sam Halewood",
    plan: "pro",
    brief: `You run Halewood Motors, a busy independent garage. It's a limited company: when asked for the company name, type "Kwik Fit (GB)" (you're testing the lookup, and pick "KWIK-FIT (GB) LIMITED" if it's offered; if asked to confirm it's yours, say yes). You're VAT registered but don't have the VAT number to hand, so you'll add it later.
Open Monday to Friday 8am to 6pm and Saturday 8am to 12pm, closed Sunday. 4 bays. You're an MOT testing station (class 4).
You do servicing, MOTs, brakes, clutches, diagnostics, air con and tyres. You're busy, so you turn down any optional extra questions. You don't do bodywork or paint. Tone: friendly but professional. Customers book online or by phone.
Prices (before VAT): full service £189, interim service £129, MOT £54.85 (no VAT on MOTs), air con regas £79, diagnostic check £60, brake pads front £120. Leave clutch and tyres blank (you quote those).
Labour rate £85 an hour before VAT. Parts markup 30%. Take a 20% deposit on quotes over £500. No-show fee £30. Quotes valid 30 days.
You have a second site: "Halewood Motors Prescot", 12 Warrington Road, Prescot L34 5QX.
Team: Jo Barnes, jo.barnes@example.com, front desk; Lee Kirk, lee.kirk@example.com, mechanic.
You want card payments (Stripe), you have a logo, you have about 800 customers in a spreadsheet to import, and you use Xero.`,
    expect: {
      vatRegistered: true,
      businessStructure: "limited_company",
      companyLookup: true,
      motSubcontracted: false,
      bays: 4,
      servicesAtLeast: 5,
      labourRate: 85,
      deposit: { pct: 20, minTotal: 500 },
      asked: ["company_name", "extra_questions"],
      branchesCard: true,
      invitesCard: true,
      handoffs: ["stripe", "logo", "import", "accounting"],
    },
  },
  {
    key: "sole-trader-vague",
    garageName: "Dave's Auto Repairs",
    ownerName: "Dave Pritchard",
    plan: "starter",
    brief: `You're Dave, a sole trader running a small one-man garage. Not VAT registered. You answer briefly and a bit vaguely, like a busy mechanic on his phone.
When asked about hours, first just type "8 till 6" and then answer any follow-up honestly: Monday to Friday, closed weekends.
You have "a couple of ramps" (2 bays) - say "a couple" first, then 2 if asked. You don't do MOTs at all; you send customers elsewhere and don't charge for it.
You do servicing, brakes, exhaust and general repairs. You don't do diagnostics on modern cars, air con or tyres. Casual tone. Customers phone you.
You don't want to do prices now ("later").
For labour rate and parts markup you're not sure. No deposits. No no-show fee. Quotes valid 14 days.
One site only, no staff, no card payments for now, no logo, no customers to import, no accounting software.
Whenever the copilot offers a "Not sure" or "Later" style answer and you'd rather skip, take it.`,
    expect: {
      vatRegistered: false,
      businessStructure: "sole_trader",
      bays: 2,
      deposit: { pct: 0, minTotal: null },
      asked: ["extra_questions"],
      notAsked: ["company_name", "quote_deposit_from"],
      branchesCard: false,
      invitesCard: false,
      handoffs: [],
    },
  },
  {
    key: "partnership-tyres-vat-inc",
    garageName: "Northgate Tyre & Exhaust",
    ownerName: "Priya Shah",
    plan: "starter",
    brief: `You're Priya, running Northgate Tyre & Exhaust as a partnership with your brother. VAT registered; your VAT number is GB123456789 (if the copilot says it couldn't be checked or HMRC has no record, say it's right).
Open Monday to Saturday 8:30am to 5:30pm, Sunday 10am to 2pm. 3 bays. MOTs: you take cars to a test centre down the road and charge customers for it.
You do tyres, exhausts, brakes, wheel alignment and batteries. You don't do servicing, clutches or diagnostics. Tone: short and to the point. Customers mostly walk in.
Prices: you'd like to set them now. Your prices include VAT: a tyre fitting is £15, wheel alignment £45, a battery fit £20. Leave the rest blank.
Labour rate: "£72 an hour including VAT". Parts markup: not sure. Deposit: none. No-show fee: none. Quotes valid 7 days.
You have 2 other sites: "Northgate Ossett" and "Northgate Batley" (no addresses to hand).
Team: you want to add your brother Raj as a partner who runs things with you, raj@northgatetyres.co.uk, and "my fitter Kev, I'll get his email later".
No card payments yet. No logo. No customers to import. You use QuickBooks.`,
    expect: {
      vatRegistered: true,
      businessStructure: "partnership",
      motSubcontracted: true,
      bays: 3,
      servicesAtLeast: 3,
      labourRate: 60,
      deposit: { pct: 0, minTotal: null },
      asked: ["extra_questions"],
      notAsked: ["company_name", "quote_deposit_from"],
      branchesCard: false, // starter plan includes one branch
      invitesCard: true,
      handoffs: [],
    },
  },
  {
    key: "ev-specialist-keen",
    garageName: "Voltworks EV",
    ownerName: "Alex Morgan",
    plan: "pro",
    brief: `You're Alex, running Voltworks EV, an electric and hybrid specialist. Limited company: when asked for the company name type "Voltworks" and pick "None of these" unless you see "VOLTWORKS EV LTD" exactly. Not VAT registered yet (turnover under the threshold).
You're keen and chatty: you say yes to the extra questions and answer them: dealer-level diagnostics, a courtesy car and Wi-Fi waiting area, jobs fitted in within a week, and no customer-supplied parts. When asked about services you type several things at once in free text.
Open Tuesday to Saturday 9am to 5pm, closed Sunday and Monday. 2 bays. No MOTs at all.
You do EV and hybrid servicing, battery health checks, diagnostics, brakes, tyres, and air con. No exhausts, clutches or timing belts (EVs don't have them). Tone: warm and nerdy. Customers book online.
Prices: EV service £149, battery health check £95, air con regas £89, brake fluid change £55. Everything else quoted.
Labour rate £95/hour. Parts markup 25%. Deposit 50% on battery work - if that isn't possible, say 25% on quotes of £300 or more. No-show fee £50. Quotes valid 14 days.
One site. No staff yet. You want card payments. No logo yet. No customers to import (brand new). You use Sage.`,
    expect: {
      vatRegistered: false,
      businessStructure: "limited_company",
      bays: 2,
      servicesAtLeast: 3,
      labourRate: 95,
      deposit: { pct: 25, minTotal: 300 },
      asked: ["extra_questions", "diagnostics", "amenities", "lead_time", "parts_policy"],
      profileFields: ["diagnostics", "amenities", "leadTime", "partsPolicy"],
      branchesCard: false,
      invitesCard: false,
      handoffs: ["stripe", "accounting"],
    },
  },
  {
    key: "later-branch",
    garageName: "Hartley Motors",
    ownerName: "Robin Hartley",
    plan: "pro",
    laterBranch: "Hartley Motors York",
    brief: `You own Hartley Motors, already up and running on the app in Leeds. You've just opened a second site, Hartley Motors York, and this chat sets up that branch only.
Address: 22 Foss Lane, York YO31 7UP. Same opening hours as the Leeds branch. 2 bays. York can't test MOTs, so you take them to the Leeds branch for the test, and still sell MOTs at York.
Copy the price list from Leeds and keep every price except the full service, which is £230 at York.
You'll add the York team later. If asked about VAT, labour rates or anything shared by the whole business, say that's already sorted.`,
    expect: {
      address: "YO31 7UP",
      openDays: [1, 2, 3, 4, 5, 6],
      bays: 2,
      motSubcontracted: true,
      prices: { "Full service": 230, "Interim service": 140, "MOT test (class 4)": 54.85 },
      asked: ["branch_hours", "bay_count", "branch_mot", "branch_price_list", "branch_team"],
      notAsked: ["business_structure", "vat_status", "labour_rate", "quote_deposit", "tone"],
      invitesCard: false,
      handoffs: [],
    },
  },
];
