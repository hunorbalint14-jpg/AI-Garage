# How product copy speaks

The staff portal mixes two voices on purpose. The rule is when to use which.

1. **Machine states use the mono terminal style.** Empty states, counts and system status: JetBrains Mono, upper case, a `//` prefix and the colour `--color-ws-text-3`. For example `// NO BOOKINGS TODAY`.
2. **Guidance is human.** Anything advising the user speaks plainly, in sans-serif and sentence case. For example "Quiet day. Add a booking or chase the 3 open quotes."
3. **Never both in one string.** A human line may follow a terminal line, but they are never joined into one.
4. **Numbers state impact.** Prefer "£860 · Today" over "high priority".
5. **Customer-facing screens are always human.** The portal, booking widget and emails never use terminal styling or emoji.

Section labels in the staff portal use `<MicroLabel>` from `@/components/staff/workshop`, not one-off `uppercase tracking-wide` classes. Convert stragglers whenever you touch a screen.
