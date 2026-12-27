-- Which job line an ordered part is for, so receiving the order puts the price
-- actually paid onto that job (#570). Losing the job line keeps the order line.
alter table public.purchase_order_items
  add column if not exists job_item_id uuid references public.job_items(id) on delete set null;

create index if not exists purchase_order_items_job_item_idx
  on public.purchase_order_items (job_item_id) where job_item_id is not null;
