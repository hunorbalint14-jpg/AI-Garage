-- Plain words for the ready-made role descriptions. Matching on the old text also
-- updates a garage's copy of a role, unless they have changed its description.
update public.role_templates t
set description = v.new, updated_at = now()
from (values
  ('Leads the location: full operational + financial + config access except staff management.',
   'Runs the branch: bookings, jobs, quotes, invoices, reports and most setup. Can''t manage the team or business settings.'),
  ('Bookings + quotes + customer-facing comms. Sees prices, not margins.',
   'Looks after customers: bookings, quotes, invoices and reminders. Sees prices, but not profit.'),
  ('Wrenches: jobs, drafts DVI quotes from notes. Cannot send quotes or see invoices.',
   'Works on jobs and writes up quotes for someone else to send. Can''t send quotes or see invoices.'),
  ('Supervised tech. Read-only customer data, can log work but no quoting/pricing.',
   'Works on jobs under supervision. Sees bookings, customers and parts, but can''t write quotes or see invoices.'),
  ('Front-of-house: bookings, customers, reminders. Reads invoices, no quoting.',
   'Runs the front desk: bookings, customers, reminders and invoices. Can''t write or send quotes.'),
  ('Stock and supplier-cost view. Sees parts margin, nothing customer-facing.',
   'Looks after stock and what it costs. Sees profit on parts, but not customers or bookings.'),
  ('Financial-only: invoices, Stripe, Xero, revenue, audit. No customer ops.',
   'Looks after the money: invoices, card payments, accounting and reports. Doesn''t see customers or bookings.'),
  ('Backwards-compatibility template matching the old "staff" preset.',
   'The basic role from before the others were added. Covers bookings, customers and reminders.')
) as v(old, new)
where t.description = v.old;
