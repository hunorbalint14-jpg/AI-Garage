# How product copy speaks

1. **Use the words a garage uses.** "No cars in the workshop", not "Nothing on the floor". No "WIP", "VED", "CSAT" or "MFA": say open jobs, road tax, customer rating and two-step sign-in.
2. **Sentence case, no `//` prefix.** Empty states, counts and status read like any other line. For example "No bookings today".
3. **Advise plainly.** For example "Quiet day. Add a booking or chase the 3 open quotes."
4. **Numbers state impact.** Prefer "£860 · Today" over "high priority".
5. **Customer-facing screens** (the portal, booking widget and emails) use no emoji.

Section labels in the staff portal use `<MicroLabel>` from `@/components/staff/workshop`, not one-off `uppercase tracking-wide` classes. Convert stragglers whenever you touch a screen.

The typewriter font (`font-mono`) is only for what people read or copy one character at a time: registrations, times, invoice numbers, reference numbers, links and codes. Labels, amounts, buttons and messages use the normal font.
