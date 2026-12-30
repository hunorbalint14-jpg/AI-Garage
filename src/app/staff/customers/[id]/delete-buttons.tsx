"use client";

import { useTransition, useState } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { useRouter } from "next/navigation";
import { MoreVertical } from "lucide-react";
import { deleteCustomer, deleteVehicle } from "../actions";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useConfirm, type ConfirmOptions } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

// Delete sits in a menu, away from the everyday buttons, and asks before it runs.
function DeleteMenu({
  menuLabel,
  label,
  question,
  onDelete,
}: {
  menuLabel: string;
  label: string;
  question: ConfirmOptions;
  onDelete: () => Promise<{ error: string } | { success: true }>;
}) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!(await confirm({ ...question, confirmLabel: label, destructive: true }))) return;
    setError(null);
    startTransition(async () => {
      const result = await onDelete();
      if ("error" in result) setError(result.error);
    });
  }

  return (
    <>
      {error && <p role="alert" className="order-last basis-full text-sm text-ws-red">{error}</p>}
      <DropdownMenu>
        <DropdownMenuTrigger
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label={menuLabel}
          disabled={pending}
        >
          {pending ? <AigSpinner /> : <MoreVertical />}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem variant="destructive" onClick={handleDelete}>
            {label}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export function CustomerMenu({ customerId }: { customerId: string }) {
  const router = useRouter();

  return (
    <DeleteMenu
      menuLabel="More actions for this customer"
      label="Delete customer"
      question={{
        title: "Delete this customer?",
        description:
          "Their vehicles, reminders, quotes and recorded payments are deleted too. Their jobs stay, but no longer show whose they are. This only works if they have no invoices, and you can't undo it.",
      }}
      onDelete={async () => {
        const result = await trySave(() => deleteCustomer(customerId));
        if ("success" in result) router.push("/staff/customers");
        return result;
      }}
    />
  );
}

export function VehicleMenu({
  vehicleId,
  customerId,
  registration,
}: {
  vehicleId: string;
  customerId: string;
  registration: string;
}) {
  const router = useRouter();

  return (
    <DeleteMenu
      menuLabel={`More actions for ${registration}`}
      label="Delete vehicle"
      question={{
        title: `Delete ${registration}?`,
        description:
          "Its MOT history, reminders and tyre checks are deleted too. Past jobs and bookings stay, but no longer show the vehicle. You can't undo this.",
      }}
      onDelete={async () => {
        const result = await trySave(() => deleteVehicle(vehicleId, customerId));
        if ("success" in result) router.refresh();
        return result;
      }}
    />
  );
}
