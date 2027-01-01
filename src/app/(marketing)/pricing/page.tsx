import { ClosingCta } from "@/components/marketing/marketing-shell";
import { gbp, PricingCards } from "@/components/marketing/pricing-cards";
import { PageIntro, Questions, TextLink } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/browser-tab";
import { TIERS } from "@/lib/tenant-plans";

const { starter, pro, growth } = TIERS;

export const metadata = marketingMetadata(
  "/pricing",
  "Garage software prices: free, Pro and Growth | AI Garage",
  `AI Garage is free for one branch. Pro is ${gbp(pro.monthlyPence)} a month and Growth is ${gbp(growth.monthlyPence)}. See what each plan includes, what it leaves out and the card fees.`,
);

const LEFT_OUT = [
  {
    plan: starter.name,
    text: "Automatic MOT, service and road tax reminders, invoice chasing, review requests, campaigns, accounting sync and the AI receptionist. You can still send reminders yourself.",
  },
  { plan: pro.name, text: "The AI receptionist." },
  { plan: growth.name, text: "Nothing. The AI receptionist answers by text, so it can start once texts are switched on." },
];

const QUESTIONS = [
  {
    q: "Is there a contract?",
    a: "No minimum term on the free plan or on monthly plans. Yearly plans are paid a year at a time. You can cancel from Settings, then Billing.",
  },
  {
    q: "What happens to my data if I stop paying?",
    a: `You keep it. Your garage moves to the free plan, and you can still make bookings, jobs and invoices. The paid features switch off, and the platform fee goes back to ${starter.feePercent}%. Owners can download customers, vehicles and invoices as a spreadsheet file at any time.`,
  },
  {
    q: "What does it cost to take a card payment?",
    a: (
      <>
        Two fees can apply. Stripe, the card company, charges its own fee, listed on{" "}
        <a href="https://stripe.com/gb/pricing" className="text-green-300 underline underline-offset-4 hover:text-green-200">
          Stripe&apos;s price page
        </a>
        . Our platform fee is {starter.feePercent}% on {starter.name}, {pro.feePercent}% on {pro.name} and nothing on {growth.name}. There is no platform
        fee on cash or bank transfers you record yourself.
      </>
    ),
  },
  {
    q: "Can I bring my data from another system?",
    a: "Yes. You can import customers, vehicles, service history, reminder dates and past invoices from a CSV file. We know the layouts of TechMan, Garage Hive and Autowork Online exports, and you can match the columns yourself for any other. You see a preview before anything is saved.",
  },
  {
    q: "What support do I get?",
    a: "Every plan has the full user manual, an AI helper that answers from it, and a support button on every staff page that sends a message to our team.",
  },
  {
    q: "What if I have more than one branch?",
    a: (
      <>
        {pro.name} covers up to {pro.maxLocations} branches and {growth.name} up to {growth.maxLocations}. See{" "}
        <TextLink href="/multi-branch-garage-software">how several branches work</TextLink>.
      </>
    ),
  },
];

export default function PricingPage() {
  return (
    <>
      <PageIntro title="Garage software prices">
        Start on the free plan, with no card needed. Move up when you want reminders sent for you, or open another branch.
      </PageIntro>
      <section className="relative z-10 mx-auto max-w-6xl px-4 pt-14 sm:px-6">
        <h2 className="sr-only">The plans</h2>
        <PricingCards />
      </section>
      <section className="relative z-10 mx-auto max-w-3xl px-4 pt-20 sm:px-6">
        <h2 className="text-3xl font-bold">What each plan leaves out</h2>
        <dl className="mt-8 divide-y divide-white/10">
          {LEFT_OUT.map(({ plan, text }) => (
            <div key={plan} className="grid gap-1 py-5 sm:grid-cols-[8rem_1fr]">
              <dt className="font-semibold">{plan}</dt>
              <dd className="leading-relaxed text-gray-300">{text}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Questions items={QUESTIONS} />
      <ClosingCta title="Try it on the free plan">Set up your garage today and add a paid plan only if you need it.</ClosingCta>
    </>
  );
}
