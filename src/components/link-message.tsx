import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentTenant } from "@/lib/tenant-data";
import { PhoneLink } from "@/components/phone-link";

/** A short full-page message to a customer, with the garage's name and number. */
export function GarageMessage({
  garage,
  phone,
  title,
  children,
}: {
  garage?: string | null;
  phone?: string | null;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main className="dark grid min-h-screen w-full place-items-center bg-[#0b0d11] px-4 text-white">
      <div className="w-full max-w-md rounded-lg border border-white/10 bg-white/[0.03] p-8 text-center">
        {garage && <p className="mb-3 text-sm font-semibold text-gray-300">{garage}</p>}
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <div className="text-sm text-gray-300">{children}</div>
        {phone && (
          <PhoneLink phone={phone} className="mt-5 inline-block rounded-lg border border-white/20 px-4 py-2.5 text-sm font-medium hover:bg-white/10">
            Call {phone}
          </PhoneLink>
        )}
      </div>
    </main>
  );
}

/** For a customer's link that no longer opens anything: takes the garage from the web address. */
export async function LinkMessage({ title, children }: { title: string; children: React.ReactNode }) {
  const org = (await getCurrentTenant())?.organization;
  const { data } = org
    ? await createAdminClient().from("organizations").select("phone").eq("id", org.id).maybeSingle()
    : { data: null };
  return (
    <GarageMessage garage={org?.name} phone={data?.phone as string | null | undefined} title={title}>
      {children}
    </GarageMessage>
  );
}
