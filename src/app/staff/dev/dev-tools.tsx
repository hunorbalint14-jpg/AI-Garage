"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { impersonateStaff, impersonateCustomer } from "./actions";
import type { DevCustomer, DevStaff } from "./page";

function StaffRow({ member }: { member: DevStaff }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleImpersonate() {
    setError(null);
    start(async () => {
      const result = await impersonateStaff(member.userId);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      window.location.assign(result.redirect);
    });
  }

  const displayName = member.fullName ?? member.email;
  const roleStyle: Record<string, string> = {
    owner: "bg-ws-amber-bg text-ws-amber dark:bg-amber-950/40 dark:text-amber-300",
    admin: "bg-ws-blue-bg text-ws-blue dark:bg-blue-950/40 dark:text-blue-300",
    manager: "bg-ws-purple-bg text-ws-purple dark:bg-purple-950/40 dark:text-purple-300",
    staff: "bg-muted text-muted-foreground",
  };

  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{displayName}</p>
          <p className="text-xs text-muted-foreground truncate">{member.email}</p>
        </div>
        <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium capitalize ${roleStyle[member.role] ?? roleStyle.staff}`}>
          {member.role}
        </span>
        {member.confirmed ? (
          <button
            onClick={handleImpersonate}
            disabled={pending}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50 transition-colors"
          >
            {pending && <AigSpinner />}
            Log in as
          </button>
        ) : (
          // Logging in as an unconfirmed account would confirm its email on
          // the owner's behalf, so the server refuses it (AI Scan alert #28).
          <span className="shrink-0 text-xs text-muted-foreground">Invite not accepted yet</span>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}
    </div>
  );
}

function CustomerRow({ customer }: { customer: DevCustomer }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleImpersonate() {
    setError(null);
    start(async () => {
      const result = await impersonateCustomer(customer.id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      window.location.assign(result.redirect);
    });
  }

  const displayName = customer.fullName ?? customer.email ?? "Unknown";

  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{displayName}</p>
          <p className="text-xs text-muted-foreground truncate">{customer.email ?? "No email"}</p>
        </div>
        {!customer.hasAuth && (
          <span className="shrink-0 rounded px-1.5 py-0.5 text-xs bg-muted text-muted-foreground">
            No portal account
          </span>
        )}
        {!customer.email ? (
          <span className="text-xs text-muted-foreground">No email — cannot test</span>
        ) : !customer.hasAuth ? (
          // A login can only be created by the customer (it must be confirmed
          // from their own inbox), so there's nothing to log in as yet.
          <span className="text-xs text-muted-foreground">Not signed up yet</span>
        ) : !customer.loginConfirmed ? (
          // Signed up but hasn't confirmed their email; impersonating would
          // confirm it for them, which the server refuses (AI Scan alert #28).
          <span className="text-xs text-muted-foreground">Email not confirmed yet</span>
        ) : (
          <button
            onClick={handleImpersonate}
            disabled={pending}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50 transition-colors"
          >
            {pending && <AigSpinner />}
            Log in as
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}
    </div>
  );
}

export function DevTools({
  customers,
  staff,
}: {
  customers: DevCustomer[];
  staff: DevStaff[];
}) {
  const [customerSearch, setCustomerSearch] = useState("");
  const [staffSearch, setStaffSearch] = useState("");

  const filteredCustomers = customers.filter((c) => {
    const q = customerSearch.toLowerCase();
    return (c.fullName?.toLowerCase().includes(q) || c.email?.toLowerCase().includes(q)) ?? true;
  });

  const filteredStaff = staff.filter((s) => {
    const q = staffSearch.toLowerCase();
    return s.email.toLowerCase().includes(q) || (s.fullName?.toLowerCase().includes(q) ?? false);
  });

  return (
    <div className="flex flex-col gap-6">
      {/* Warning banner */}
      <div className="rounded-lg border border-ws-red-border dark:border-red-800 bg-ws-red-bg dark:bg-red-950/30 px-4 py-3">
        <p className="text-sm font-semibold text-ws-red dark:text-red-300">Owner-only impersonation</p>
        <p className="text-xs text-ws-red dark:text-red-400 mt-1">
          Click <strong>Log in as</strong> to switch session immediately. Your original session is preserved in a stash cookie; an <strong>Exit</strong> button appears at the bottom of the screen to restore it.
        </p>
      </div>

      {/* Staff section */}
      <section className="rounded-lg border p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Staff portal</h2>
          <input
            type="search"
            placeholder="Search staff…"
            value={staffSearch}
            onChange={(e) => setStaffSearch(e.target.value)}
            className="rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1 text-xs w-40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
        <p className="text-xs text-muted-foreground">Log in to the staff portal as any team member.</p>
        {filteredStaff.length === 0 ? (
          <p className="text-xs text-muted-foreground">No staff found.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredStaff.map((s) => (
              <StaffRow key={s.userId} member={s} />
            ))}
          </div>
        )}
      </section>

      {/* Customer section */}
      <section className="rounded-lg border p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Customer portal</h2>
          <input
            type="search"
            placeholder="Search customers…"
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
            className="rounded-md border border-black/20 dark:border-white/25 bg-transparent px-2 py-1 text-xs w-44 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Log in as a customer to see their portal view. Only customers who have created and confirmed a login can be impersonated.
        </p>
        {filteredCustomers.length === 0 ? (
          <p className="text-xs text-muted-foreground">No customers found.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredCustomers.map((c) => (
              <CustomerRow key={c.id} customer={c} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
