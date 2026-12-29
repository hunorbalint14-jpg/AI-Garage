// Shared looks of the sign-in, sign-up and password pages. The colour comes from
// the variables AuthPage sets. Kept out of auth-fields.tsx: a server component
// can't read plain values from a "use client" file.

export const authCardCls =
  "w-full rounded-2xl border border-white/10 bg-white/[0.03] p-6 shadow-2xl backdrop-blur-md sm:p-8";

export const authFocusCls = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

// 16px on phones: iOS zooms the page in on anything smaller.
export const authInputCls = `h-11 w-full rounded-lg border border-white/40 bg-white/5 px-3 text-base text-white placeholder:text-gray-400 sm:text-sm ${authFocusCls}`;

export const authLinkCls = `inline-block rounded py-1 underline underline-offset-4 hover:text-white ${authFocusCls}`;

export const authButtonCls = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-(--brand) px-4 text-sm font-semibold text-(--on-brand) shadow-lg transition-opacity hover:opacity-90 disabled:opacity-60 ${authFocusCls}`;
