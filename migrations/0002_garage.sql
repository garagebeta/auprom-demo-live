-- Per-user garage data. Composite PKs keep shops isolated from each other.
create table if not exists shops (
  user_id    text primary key,
  name       text not null,
  phone      text not null default '',
  address    text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists customers (
  user_id    text not null,
  id         text not null,
  name       text not null,
  phone      text not null default '',
  line_id    text not null default '',
  email      text not null default '',
  address    text not null default '',
  notes      text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists customers_user_id_idx on customers (user_id);

create table if not exists jobs (
  user_id             text not null,
  id                  text not null,
  job_number          text not null,
  plate               text not null,
  brand               text not null default '',
  model               text not null default '',
  year                text not null default '',
  color               text not null default '',
  mileage             text not null default '',
  customer_id         text not null,
  job_type            text not null,
  insurance_company   text not null default '',
  claim_number        text not null default '',
  status              text not null,
  received_at         timestamptz not null,
  promised_at         text not null default '',
  delivered_at        text not null default '',
  advisor             text not null default '',
  mechanic            text not null default '',
  notes               text not null default '',
  damages             jsonb not null default '[]'::jsonb,
  cost_parts          integer not null default 0,
  cost_labor          integer not null default 0,
  cost_other          integer not null default 0,
  quoted_price        integer not null default 0,
  discount            integer not null default 0,
  paid_amount         integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists jobs_user_id_idx on jobs (user_id);
create unique index if not exists jobs_user_job_number_idx on jobs (user_id, job_number);
