import { gbp } from "@/components/marketing/pricing-cards";
import { TextLink, TopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/browser-tab";
import { TEXTS_NOTE } from "@/lib/platform-seo";
import { planWithFeature, TIERS } from "@/lib/tenant-plans";

const plan = planWithFeature("automations") ?? TIERS.pro;

export const metadata = marketingMetadata(
  "/mot-reminder-software",
  "MOT reminder software for garages | AI Garage",
  "Remind customers before their MOT or service is due, with a link to book. MOT dates come from DVSA and are checked every day. Made for UK garages.",
);

export default function MotRemindersPage() {
  return (
    <TopicPage
      title="MOT reminder software for garages"
      intro="AI Garage knows when each customer's MOT and service are due, and reminds them with a link to book with you."
      sections={[
        {
          title: "How it works",
          points: [
            "Type in a registration, and the MOT due date comes from DVSA.",
            "MOT dates are checked every day, so a car tested somewhere else doesn't get a wrong reminder.",
            "Customers hear from you 30 days before the date. You can change the number of days.",
            "The message names your garage, gives your address and links to your booking page.",
          ],
        },
        {
          title: "Customers don't get pestered",
          points: [
            "Someone with two cars, or an MOT and a service due together, gets one message about all of it.",
            "No MOT reminder goes out for a car that is already booked in for its MOT.",
            "With several branches, the reminder comes once, from the customer's own branch.",
            "Nothing is sent automatically until you switch your branch live, so you can check your data first.",
          ],
        },
        {
          title: "Win back customers who went elsewhere",
          text: "When DVSA shows that a customer's car had its MOT at another garage, AI Garage puts it on a list. You can then get in touch before the next one is due.",
        },
        {
          title: "What it costs",
          text: (
            <>
              Automatic reminders for MOT, service and road tax are on the {plan.name} plan, at {gbp(plan.monthlyPence)} a month. On
              the free plan you see who is due in the next 60 days and send each reminder yourself.{" "}
              <TextLink href="/pricing">Compare the plans</TextLink>.
            </>
          ),
        },
      ]}
      questions={[
        { q: "Are reminders sent by text or email?", a: TEXTS_NOTE },
        {
          q: "Can I use my existing customer list?",
          a: "Yes. Import customers, vehicles and reminder dates from a CSV file, including exports from TechMan, Garage Hive and Autowork Online.",
        },
        {
          q: "Can I write my own reminder?",
          a: "Yes, when you send one yourself. You can write it, or ask the AI for a draft and change it. Automatic reminders are written for you.",
        },
      ]}
      closing={{ title: "See who is due at your garage", text: "Set up on the free plan, import your customers and look at the list." }}
    />
  );
}
