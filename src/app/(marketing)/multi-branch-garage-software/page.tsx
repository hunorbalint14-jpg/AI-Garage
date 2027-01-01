import { gbp } from "@/components/marketing/pricing-cards";
import { TextLink, TopicPage } from "@/components/marketing/topic-page";
import { marketingMetadata } from "@/lib/browser-tab";
import { TIERS } from "@/lib/tenant-plans";

const { pro, growth } = TIERS;

export const metadata = marketingMetadata(
  "/multi-branch-garage-software",
  "Garage software for several branches | AI Garage",
  "Run two or more garages from one account. Customers are known at every branch, and each site keeps its own bookings, jobs and invoices.",
);

export default function MultiBranchPage() {
  return (
    <TopicPage
      title="Garage software for several branches"
      intro="Run all your garages from one account. Customers are known at every branch, and each branch keeps its own diary, jobs and invoices."
      sections={[
        {
          title: "Shared across the business",
          points: [
            "Customers and their cars. Someone who registers at one branch is known at all of them.",
            "Each car's MOT, service and road tax dates.",
            "Service plans.",
            "Money in and money owed across all branches, for owners and accountants.",
          ],
        },
        {
          title: "Kept separate for each branch",
          points: [
            "Bookings, bays, opening hours and the services you offer.",
            "Jobs, stock and invoices.",
            "Reminder settings, and when the branch goes live.",
          ],
        },
        {
          title: "The right people see the right things",
          text: "Owners and admins manage every branch. Accountants see the money across all of them. Everyone else sees the jobs and bookings at the branches they work at, and people who work at more than one can switch from the menu at the top.",
        },
        {
          title: "Customers know where to go",
          text: "Emails about bookings, jobs and reminders give the branch's name and address. A customer whose cars have been to two branches gets one reminder, from their own branch.",
        },
        {
          title: "What it costs",
          text: (
            <>
              {pro.name} covers up to {pro.maxLocations} branches for {gbp(pro.monthlyPence)} a month in total. {growth.name} covers up to{" "}
              {growth.maxLocations} for {gbp(growth.monthlyPence)}
              {growth.perExtraLocationPence ? `, then ${gbp(growth.perExtraLocationPence)} a month for each one after that` : ""}.{" "}
              <TextLink href="/pricing">Compare the plans</TextLink>.
            </>
          ),
        },
      ]}
      questions={[
        {
          q: "Can I start with one branch and add more later?",
          a: "Yes. Start on the free plan with one branch. Move to a paid plan when you add the second, and your customers and history stay as they are.",
        },
        {
          q: "Can one branch go live before the others?",
          a: "Yes. Each branch has its own switch, and its automatic customer messages are held until you turn it on.",
        },
      ]}
      closing={{ title: "Start with one branch", text: "Set up your first garage for free, then add the others when you're ready." }}
    />
  );
}
