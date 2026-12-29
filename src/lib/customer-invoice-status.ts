import { outstandingOf } from "@/lib/allocation";

/** An invoice's state in the customer's words, with the amount to show beside it. */
export function customerInvoiceStatus(inv: { status: string; due_at: string; total: number; amount_paid?: number | null }): {
  label: string;
  style: string;
  amount: number;
} {
  const total = Number(inv.total);
  if (inv.status === "sent") {
    const amount = outstandingOf(inv);
    if (amount === 0) return { label: "Paid", style: "bg-green-500/20 text-green-400", amount: total };
    if (new Date(inv.due_at) < new Date()) return { label: "Overdue", style: "bg-red-500/20 text-red-400", amount };
    if (Number(inv.amount_paid ?? 0) > 0) return { label: "Part paid", style: "bg-blue-500/20 text-blue-400", amount };
    return { label: "To pay", style: "bg-blue-500/20 text-blue-400", amount };
  }
  if (inv.status === "paid") return { label: "Paid", style: "bg-green-500/20 text-green-400", amount: total };
  if (inv.status === "part_refunded") return { label: "Part refunded", style: "bg-purple-500/20 text-purple-300", amount: total };
  if (inv.status === "refunded") return { label: "Refunded", style: "bg-purple-500/20 text-purple-300", amount: total };
  return { label: inv.status, style: "bg-gray-500/20 text-gray-400", amount: total };
}
