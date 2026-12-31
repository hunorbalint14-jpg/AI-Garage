# AI Garage brand guidelines

> Last updated: 31 December 2026
> Status: draft for the owner to approve

This is the brand of AI Garage, the platform. It does not cover the brands of the garages that use it, except where the two appear together (section 6).

It keeps the look and voice the product already has. Every section is marked:

- **[Today]** is taken from the code or the brand kit, with the file named.
- **[Proposed]** is new, and nothing in the product follows it yet unless it says so.

Section 8 lists where the product disagrees with its own brand today. Section 9 lists the owner's decisions, made and open.

## Quick reference

| Element | Value | Status |
|---|---|---|
| Name in text | AI Garage, two words | Today, with exceptions (section 8) |
| Headline | Run the whole garage. Let AI do the typing. | Today |
| Category line | Garage management software for UK independents | Today |
| Brand colour | Green `#22c55e` on ink `#0b0d11` | Today |
| Brand font | Space Grotesk, with JetBrains Mono for codes | Today in the kit, staff portal and emails; not on the public site |
| Logo | FrameG: a square G with "AI" inside | Today |
| Voice | Plain, practical, honest, on the garage's side | Proposed summary of the existing writing rules |

---

## 1. Who it is for and what it promises

### Audiences [Today]

The landing page, the roles in the product and `docs/ai-garage-policy-build-spec.md` describe these groups. AI Garage sells to the first two.

| Audience | What they need | What we say | Call to action |
|---|---|---|---|
| Owner of an independent garage | Less time on admin, and paid on time | Run the whole garage. Let AI do the typing. | Get started free |
| Owner of several branches | One view of the business, with each site kept separate | One account, every branch. | Get started free |
| Front desk and technicians | Quick to use on a desk PC or a phone in the workshop | Nobody re-types anything. | None: they are invited by the garage |
| Accountant or bookkeeper | Clean records without re-keying | Invoices, payments and refunds sync to Xero, QuickBooks or Sage. | None: they are invited by the garage |
| The garage's customers | To book, approve and pay easily | The garage speaks to them, not us (section 6) | The garage's own |

### Positioning [Proposed]

**Mission.** We take the typing and chasing out of running a garage, so the people in it can get on with the cars and the customers.

**Positioning statement.** AI Garage is garage management software for independent UK garages that want one system from booking to paid. AI drafts the messages, quotes and reports, and the garage decides what is sent.

**Value proposition.** For independent UK garages that lose hours to paperwork and follow-up, AI Garage puts bookings, jobs, health checks, quotes, invoices and payments in one place. A garage can start on a free plan, bring its own data across and set itself up.

### Key messages

The first column is on the landing page today, in `src/components/marketing/landing-page.tsx`. The pairing with a need and a proof point is proposed.

| Message [Today] | Need it answers | Proof in the product |
|---|---|---|
| Run the whole garage. (line 512) | Too many separate tools | Booking, job board, health check, quote, invoice and card payment are one flow |
| AI that does the typing. You stay in charge. (line 610) | Worry about AI saying the wrong thing | Text that AI writes for a message, quote or report can be edited before it is sent (line 612) |
| Your brand. Your customers. (line 588) | Fear of losing the customer to a platform | Each garage has its own web address, logo and colours |
| AI Garage never holds your takings. (line 147) | Worry about money | Card payments go to the garage's own Stripe account |
| Moving in is the easy part. (line 652) | Fear of switching | Import with a preview; automatic customer messages are held until the branch goes live |
| Start free. Pay less per payment as you grow. (line 667) | Price risk | Plans and fees are read from `src/lib/tenant-plans.ts` |

### Short descriptions [Proposed]

Use these instead of writing a new one each time.

- **One line:** Garage management software for UK independents.
- **Search and share text:** Bookings, jobs, quotes, invoices and card payments in one system for independent UK garages. AI does the typing; you stay in charge. Free to start.
- **Thirty seconds:** Most garages run on a diary, a spreadsheet and somebody's memory. AI Garage puts the whole visit in one system, from the booking to the paid invoice. It turns a technician's shorthand into plain English, drafts the customer's message and suggests labour times, and you check it before it goes. It is free to start, and you can bring your data from your old system.

### Claims we can and cannot make

| Topic | Say | Do not say | Source |
|---|---|---|---|
| Making Tax Digital | Works with HMRC-recognised software such as Xero, QuickBooks and Sage | That AI Garage is HMRC-recognised, or files VAT returns | `src/app/staff/settings/mtd-readiness-card.tsx:6` |
| Contract templates | Templates, for convenience | "Compliant", or that we handle the garage's legal duties | `docs/ai-garage-policy-build-spec.md:152` |
| AI | Suggests, drafts, writes up | That it diagnoses, decides or replaces a technician | `docs/ai-garage-policy-build-spec.md:147` |
| Service plans | The garage sells the plan; we supply the software | That AI Garage sells or runs the plan | `docs/ai-garage-policy-build-spec.md` section 1 |
| New features | Show the Beta label while it is listed as beta | Present a beta feature as finished | `src/lib/beta-registry.ts` |
| Prices | Read them from the plan settings | Type a price into copy | `src/lib/tenant-plans.ts` |
| Other garage systems | "Import from TechMan, Garage Hive or Autowork Online" | A comparison nobody has checked recently | `src/components/marketing/landing-page.tsx` |

---

## 2. Color Palette

The names and hex codes are [Today]. The rules under each table are [Proposed] unless a file is named. (Some headings use American spelling because the brand skill's scripts look for it.)

### Primary Colors

Source: `AIGarage-brand/README.md`, "Brand tokens".

| Name | Hex | Usage |
|---|---|---|
| Green | #22c55e | The mark, platform buttons, small accents |
| Ink | #0b0d11 | Dark page background, text on light and on green |

### Secondary Colors

Source: `AIGarage-brand/README.md`, "Brand tokens".

| Name | Hex | Usage |
|---|---|---|
| Paper | #f5f4f0 | Warm light background for documents |
| White | #ffffff | Text on ink, light backgrounds, print |

### Neutral Palette

The staff portal's workshop greys, from `src/app/globals.css:61`. In code, use the name and never the hex.

| Name | Hex | Usage |
|---|---|---|
| ws-page | #0e1014 | Page |
| ws-card | #15181d | Card |
| ws-hover | #1c2026 | Hover and inset |
| ws-border | #2a2f37 | Borders |
| ws-text | #e6e8eb | Main text |
| ws-text-2 | #9aa1ad | Secondary text |
| ws-text-3 | #8a92a0 | Faint labels |

### Semantic Colors

Staff portal only, from `src/app/globals.css:71`.

| State | Hex | Usage |
|---|---|---|
| ws-amber | #ffb020 | The one main action on a page, and "needs attention" |
| ws-green | #5fdd9d | Done, paid, approved |
| ws-red | #ff5b5b | Overdue, failed, unsafe |
| ws-blue | #7ec8ff | Information |

### How the colours divide up

- **Green belongs to AI Garage.** It is for the logo, the public site and emails sent as AI Garage. [Today]
- **Amber belongs to the work.** In the staff portal the main button is amber, once per page (`src/components/ui/button.tsx:12`). Do not turn it brand green: green already means "done" there. [Today]
- **The garage's colour belongs to the garage.** It leads on every page and email its customers see. [Today]
- **Keep green scarce.** On an AI Garage page, about nine tenths should be ink, greys and white. [Proposed]
- **No other hue for the platform.** Indigo, blue and purple are not AI Garage colours. [Proposed]

### Contrast

Calculated with the WCAG 2.1 formula. Normal text needs 4.5:1; large text and icons need 3:1.

| Pair | Ratio | Result |
|---|---|---|
| Green on ink, or ink on green | 8.53:1 | Good for any text |
| White on ink | 19.45:1 | Good for any text |
| Ink on paper | 17.67:1 | Good for any text |
| Rail `#0a0c0f` on amber | 10.71:1 | Good for any text |
| ws-text-3 on ws-card | 5.68:1 | Good for any text |
| **White on green** | 2.28:1 | Fails: use ink on green |
| **Green on white** | 2.28:1 | Fails: never use as text |
| **Green on paper** | 2.07:1 | Fails: never use as text |

For green text on a light page, use `#15803d`, which is 5.02:1 on white and 4.56:1 on paper. [Proposed]

---

## 3. Typography

### Font Stack

```css
--font-heading: 'Space Grotesk', 'Inter', system-ui, -apple-system, sans-serif;
--font-body: 'Space Grotesk', 'Inter', system-ui, -apple-system, sans-serif;
--font-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace;
```

**[Today]** Where each font is used:

| Surface | Font | Source |
|---|---|---|
| Brand kit | Space Grotesk, JetBrains Mono | `AIGarage-brand/README.md` |
| Staff portal | Space Grotesk, JetBrains Mono | `src/app/staff/layout.tsx:68` |
| Platform admin | Space Grotesk, JetBrains Mono | `src/app/admin/layout.tsx:16` |
| Emails | Space Grotesk, falling back to Segoe UI, Helvetica, Arial | `src/lib/email-layout.ts:24` |
| Public site, sign-in, garages' customer pages | Geist | `src/app/layout.tsx:15` |

**[Proposed]** AI Garage's own pages (landing, sign-up, sign-in, status, legal) use Space Grotesk. Garages' customer pages stay on Geist, which is neutral next to any garage's logo.

### Rules

- Weights: 400 for text, 600 for labels and buttons, 700 for headings. The wordmark is 600 with -0.02em spacing. [Proposed, except the wordmark]
- JetBrains Mono is only for what people read or copy one character at a time: registrations, times, invoice numbers, links and codes. Amounts and labels use the normal font. [Today, `docs/writing-style.md`]
- Sentence case everywhere. The only capitals are small section labels, which use `<MicroLabel>` in the staff portal. [Today]

### Sizes for AI Garage pages

Taken from the landing page as it is. [Today]

| Element | Phone | Desktop | Weight |
|---|---|---|---|
| Main headline | 36px | 72px | 800 |
| Section heading | 30px | 36px | 700 |
| Lead paragraph | 18px | 18px | 400 |
| Card text | 14px | 14px | 400 |

---

## 4. Logo

### The mark [Today]

FrameG is a square letter G drawn as one thick line, with "AI" inside it. The files are in `AIGarage-brand/`, copied to `public/brand/`. `AIGarage-brand/README.md` has the full table of which file goes where.

| Situation | File in `public/brand/` |
|---|---|
| Dark page (the default) | `logo/aigarage-logo-horizontal-on-dark.svg` |
| White page or print | `logo/aigarage-logo-horizontal-on-light.svg` |
| Small space on dark | `mark/aigarage-mark-on-dark.svg` |
| On a green tile | `mark/aigarage-mark-on-brand.svg` |
| Over a photo | `logo/aigarage-logo-mono-white.svg` |
| One-colour print | `logo/aigarage-logo-mono-black.svg` |

### Rules [Today]

- Leave clear space equal to the mark's width on every side.
- Never show the mark below 16px on screen or 8mm in print.
- Do not recolour, stretch, rotate, outline, shade or add a gradient to it.
- Do not put the green mark on a green or red background.

### Additions [Proposed]

- Below 24px the "AI" inside the G cannot be read. Use the mark without the letters at those sizes. A version for this needs drawing.
- The word next to the mark is artwork and stays closed up. Everywhere it is typed, including `alt` text, the name is "AI Garage".
- The moving version of the mark is for loading in the staff portal only, and holds still for people who ask for less motion (`src/app/globals.css`, `.aig-mark`). Garages' customer pages use a plain ring (`src/components/ui/spinner.tsx`). The mark never moves as decoration.

---

## 5. Voice

### Brand Personality

[Proposed] This names what `docs/writing-style.md` and the landing page already do.

| Trait | Description |
|---|---|
| **Plain** | Uses the words a garage uses, in short sentences |
| **Practical** | Says what to do next, and puts a number on it |
| **Honest** | Says what a feature does, what it costs and what it does not do |
| **On your side** | The garage is in charge; we do the typing |

| We are | We are not |
|---|---|
| Plain: "No cars in the workshop" | Slangy or clever: "Nothing on the floor" |
| Practical: "Add a booking or chase the 3 open quotes" | Vague: "Boost your efficiency" |
| Honest: "Suggested labour times, ready to check" | Overselling: "Perfect quotes every time" |
| On your side: "Your team writes; AI helps when asked" | AI-first: "Our AI runs your garage" |

The first example in each of the first two rows is from `docs/writing-style.md`, and the last is from the landing page (line 269). The others are written for this guide.

### Tone by place

| Place | Tone | Example |
|---|---|---|
| Landing page | Confident and short | "Run the whole garage. Let AI do the typing." [Today] |
| Staff portal | Calm, with the next step | "Quiet day. Add a booking or chase the 3 open quotes." [Today] |
| Emails sent as AI Garage | Friendly, one job per email | "Your online booking page is ready to share." [Proposed, shortened] |
| Something went wrong | What happened, then what to do | "Your AI Garage payment failed. Update your card to keep your plan's features." [Today, shortened] |
| Messages from a garage | The garage's voice, never ours | Set by the garage's own AI setup answers [Today] |

### Writing rules [Today]

From `docs/writing-style.md` and `src/lib/ai-messages.ts`:

1. Use the garage's own words.
2. Sentence case, and no `//` before labels.
3. Advise plainly.
4. Show what something is worth: "£860 · Today", not "high priority".
5. No emoji in anything a customer sees.
6. British English.

### Talking about AI [Proposed]

- AI is the helper in the sentence, not the hero. The garage does the work; AI does the typing.
- Name the task, not the technology: "Turns shorthand into plain English", not "Powered by advanced language models".
- Wherever AI writes something, say that it can be checked and changed.
- Say "AI" once in a headline at most. The name already says it.

### Forbidden Phrases

[Today] for the first four, from rule 1 of the writing style file. The rest are [Proposed].

- WIP: say open jobs
- VED: say road tax
- CSAT: say customer rating
- MFA: say two-step sign-in
- Two-factor: say two-step sign-in
- Tenant: say garage
- Operating system: say garage management software
- Seamless: say what happens
- Revolutionary: say what changed
- Leverage: say use

### Before and after [Proposed]

| Today | Better |
|---|---|
| "The AI-powered garage platform." (share card) | "Run the whole garage. Let AI do the typing." |
| "Operating system for service shops." (installed app) | "Garage management software for UK independents." |
| "Passkeys and two-factor sign-in" (landing page) | "Passkeys and two-step sign-in" |
| "make every job a mini P&L" (landing page) | "show the profit on every job" |

---

## 6. AI Garage next to a garage's brand

This is what makes AI Garage's brand unusual: most people who see it are looking at somebody else's business.

### Who leads [Today]

| Surface | Who leads | How AI Garage appears |
|---|---|---|
| Public site, sign-up, status, legal | AI Garage | Full logo, green |
| Emails sent as AI Garage | AI Garage | Avatar, name, green (`src/lib/email.ts`, `renderPlatformEmail`) |
| Staff portal | The garage, on workshop greys | Mark in the support panel, and between pages while they load (`src/components/nav-progress.tsx`) |
| Garage's customer pages | The garage | "Powered by AI Garage" under the booking form (`src/app/book/booking-widget-form.tsx:668`) |
| Emails from a garage | The garage | "Smith Motors via AI Garage" as sender; "Sent via AI Garage" at the foot |
| Printed invoice and quote | The garage | Nothing |

### Rules

Rule 2 was decided by the owner on 31 December 2026. The product follows it: the loading sign is `src/components/ui/spinner.tsx`, and the tab icon and link previews, with the garage's initials on its colour, are `src/lib/browser-tab.ts`. The others are [Proposed].

1. **The garage always leads.** On anything its customers see, the garage's name, logo and colour come first and are larger.
2. **We sign quietly.** One line of small grey text: "Powered by AI Garage" on a page, "Sent via AI Garage" on a message. No logo and no green. That includes the loading mark, the browser tab icon and the preview of a shared link, which are the garage's own or neutral.
3. **One credit per page or message.** The sender name of an email is not counted, because it is there to show the email is genuine.
4. **Never put the two logos side by side.** It suggests that the garage is a branch or a partner of ours.
5. **Name the branch.** This is already the rule for every customer message (`src/lib/garage-identity.ts`).
6. **Borrow nothing.** A garage with no colour set gets a neutral grey, never AI Garage's green.

---

## 7. Imagery

**[Today]** The product uses no photographs or illustrations. The public site is a dark page with soft green glows, a faint 40px grid (`src/components/animated-background.tsx`), thin line icons from Lucide, and a drawn phone screen showing a real task.

**[Proposed]** Keep it that way and show the product. If photographs are needed later, use real UK garages, real people at work and right-hand-drive cars with invented number plates.

### Base Prompt Template

```
Working UK independent garage, near-black background #0b0d11, soft green #22c55e rim light used sparingly, cool grey surfaces, natural workshop light, documentary style, sharp detail, uncluttered, space for text
```

### Style Keywords

| Category | Keywords |
|---|---|
| **Lighting** | natural workshop light, soft green rim light |
| **Mood** | calm, capable, busy but tidy |
| **Composition** | one subject, clear space for text |
| **Treatment** | near-black, cool grey, a little green |
| **Aesthetic** | documentary, practical |

### Visual Mood Descriptors

- A well-run workshop at eight in the morning
- Confident without showing off

### Visual Don'ts

| Avoid | Reason |
|---|---|
| Robots and glowing brains | Makes AI the hero |
| Supercars and showrooms | Not our customers |
| Left-hand-drive cars | Not the UK |
| Purple or blue gradients | Not our colours |
| Readable real number plates | Personal data |

---

## 8. Where the product breaks its own brand today

Found while writing this, checked in the code on 31 December 2026, and on the live site where it says so. **Only row 4 has been fixed.** Most important first.

| # | What is wrong | Where | Suggested fix |
|---|---|---|---|
| 1 | Sharing ai-garage.co.uk shows an indigo card with no logo and a "Book online" button, which is wrong for a garage owner. Confirmed on the live site. | `src/app/opengraph-image.tsx:19` | For AI Garage itself: green, the logo, the headline and no button |
| 2 | The landing page says win-back "runs itself". The product finds the customers, but staff send each message. | `src/components/marketing/landing-page.tsx:202`, `:519`; `src/app/staff/win-back/` | Move win-back out of both "runs itself" sentences |
| 3 | The same sentence promises automatic MOT reminders and reviews, just above "Free Starter plan". Those need the Pro plan. | `src/components/marketing/landing-page.tsx:519`, `:531`; `src/lib/tenant-plans.ts` | Say "on Pro" near the promise |
| 4 | **Fixed.** "Customers see your garage — not ours", but the AI Garage mark showed while garages' pages loaded and inside their buttons, and AI Garage's icon was in the browser tab and in link previews. | `src/components/ui/spinner.tsx`, `src/lib/browser-tab.ts`, `src/app/garage-icon.png/route.tsx` | Done: a plain ring, a tab icon with the garage's initials on its colour, and link previews with the garage's name and picture |
| 5 | The logo's letters are live text and no SVG loads the font, so each device shows its own font. The kit's README says the font is loaded. | All 23 brand SVG designs; `AIGarage-brand/README.md` | Convert the letters to outlines once |
| 6 | The installed app is called "AIGarage", "Operating system for service shops." | `public/manifest.webmanifest`, `public/brand/icon/site.webmanifest` | "AI Garage", with the category line |
| 7 | The public site is not in the brand font. Confirmed on the live site. | `src/app/layout.tsx:15` | Open decision 2 below |
| 8 | Three different logos: FrameG, a heartbeat line in platform admin, and a green dot on the shared-document page. | `src/app/admin/layout.tsx:99`, `src/app/docs/[slug]/route.ts:140` | FrameG in all three |
| 9 | White "AI" on green in the app icons, avatar and email logo is 2.28:1, below the 3:1 needed for graphics. | `mark/aigarage-mark-on-brand.svg` and the green icons | Make the letters ink, like the G |
| 10 | Green "AI" on white in the light logo is also 2.28:1. | `logo/aigarage-logo-horizontal-on-light.svg` | Make it ink, or `#15803d` |
| 11 | Small copy slips: "two-factor", "aging", "P&L". | `src/components/marketing/landing-page.tsx:328`, `:172`, `:188` | "two-step", "ageing", "profit" |
| 12 | The kit and the live files have drifted: the main favicon differs, and the kit's copy has no colours in it. The spinner folder that the CSS mentions does not exist. | `AIGarage-brand/icon/aigarage-favicon.svg`, `src/app/globals.css:460` | Keep one copy and delete the other |

Two more to confirm, because the code alone cannot settle them:

- **Replies.** Emails sent as AI Garage say "Just reply — a human reads these" (`src/lib/activation-emails.ts`), but they set no separate reply address. Check that somebody reads the sending address.
- **"Tamper-proof."** The landing page (line 157) uses it for signed work authorisations. The record is a fixed copy that staff cannot edit, but it is not sealed against us. "A fixed record" is safer.

---

## 9. Decisions for the owner

### Decided

- **How visible is AI Garage on a garage's customer pages?** Quiet: one line of grey text, with no logo, loading mark or tab icon of ours (31 December 2026). "Customers see your garage — not ours" stays on the landing page.

### Still open

This draft assumes the first option in each case.

1. **Keep the current look, or change it?** Assumed: keep. The mark, green and dark style are distinct and used widely; the problems in section 8 are about consistency.
2. **Which font on the public site?** Assumed: Space Grotesk. Keeping Geist is also reasonable, but then the kit should say so.

---

## 10. Checklist before something goes out

- [ ] The name is typed "AI Garage"
- [ ] The logo file matches the background, with clear space around it
- [ ] Text on green is ink, not white; no green text on white
- [ ] Only one green thing asks for attention
- [ ] If a garage's customer will see it, the garage leads and we have one grey credit
- [ ] Every claim is true today, on the plan it is shown next to
- [ ] Beta features are labelled
- [ ] AI is described as a helper, and the reader can see they stay in charge
- [ ] British English, sentence case, no emoji for customers

---

## Using this file with the brand skill

`inject-brand-context.cjs` reads this file to give an AI tool the brand's colours, font, voice and image style.

Do not run `sync-brand-to-tokens.cjs` here. It creates a second set of colour files, and this project's colours live in `src/app/globals.css`.
