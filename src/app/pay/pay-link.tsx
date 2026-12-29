/** To Stripe's payment page. A plain link, because /pay/[id] is a route that redirects off the site. */
export function PayLink({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <a
      href={`/pay/${id}`}
      className="mt-5 inline-block rounded-lg bg-green-500 px-5 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-green-400"
    >
      {children}
    </a>
  );
}
