import { gbp } from "@/components/marketing/pricing-cards";
import { TextLink, TopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/browser-tab";
import { TEXTS_NOTE } from "@/lib/platform-seo";
import { aiUses, TIERS } from "@/lib/tenant-plans";

const { starter, pro } = TIERS;

export const metadata = marketingMetadata(
  "/free-garage-management-software",
  "Free garage management software for UK garages | AI Garage",
  "Run bookings, job cards, quotes, invoices and card payments for one garage, free. No card needed and no end date. See what is included and the limits.",
);

export default function FreePlanPage() {
  return (
    <TopicPage
      title="Free garage management software"
      intro={`AI Garage's ${starter.name} plan runs one garage for free. It isn't a trial, and you don't need a card to sign up.`}
      sections={[
        {
          title: "What you get for free",
          points: [
            "A booking calendar, and a booking page where customers pick a free time.",
            "A job board, with parts, labour and time on every job.",
            "Quotes your customers approve on their phone, and invoices with VAT worked out.",
            "Card payments into your own Stripe account.",
            "Make, model and MOT history from DVLA and DVSA when you type in a registration.",
            "A customer account area and a one-page website in your garage's colours.",
          ],
        },
        {
          title: "What the limits are",
          points: [
            "One branch.",
            `A ${starter.feePercent}% platform fee on card payments taken through AI Garage, on top of Stripe's own fee.`,
            `About ${aiUses(starter.aiMonthlyPence)} uses of the AI tools a month.`,
            `${starter.textsMonthly} texts to customers a month. ${TEXTS_NOTE}`,
            "You send MOT and service reminders yourself. The system shows you who is due.",
            "No Xero, QuickBooks or Sage connection, and no marketing campaigns.",
          ],
        },
        {
          title: "How we make money from it",
          text: (
            <>
              We earn the platform fee when your customers pay by card through AI Garage. Some garages will also want{" "}
              {pro.name} at {gbp(pro.monthlyPence)} a month, which sends reminders for you and lowers the fee to {pro.feePercent}%. You can{" "}
              <TextLink href="/pricing">compare the plans</TextLink>.
            </>
          ),
        },
      ]}
      questions={[
        { q: "Is it free for good?", a: "Yes, the free plan has no end date." },
        {
          q: "Do I have to take payments through it?",
          a: "No. You can record cash, card machine and bank payments yourself, and there is no platform fee on those.",
        },
        {
          q: "Can I move my customer list over?",
          a: "Yes. You can import customers, vehicles, service history and past invoices from a CSV file on the free plan, and see a preview before anything is saved.",
        },
      ]}
      closing={{ title: "Set up your garage for free", text: "You can add sample data to look around first, then remove it in one click." }}
    />
  );
}
