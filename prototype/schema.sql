-- Database schema for the potluck invitation prototype.
-- Runs on Postgres, including Supabase. Safe to run more than once.

create table if not exists events (
  id               text primary key,
  host_key         text unique not null,
  title            text not null,
  host_name        text not null default '',
  starts_at        text not null default '',
  location         text not null default '',
  message          text not null default '',
  potluck          boolean not null default false,
  categories       text[] not null default '{}',
  allow_free_text  boolean not null default true,
  max_per_category integer not null default 3,
  created_at       timestamptz not null default now()
);

create table if not exists guests (
  id         text primary key,
  event_id   text not null references events(id) on delete cascade,
  token      text unique not null,
  name       text not null,
  phone      text not null,
  rsvp       text,
  headcount  integer,
  created_at timestamptz not null default now()
);
create index if not exists guests_event_idx on guests(event_id);

create table if not exists claims (
  id         text primary key,
  event_id   text not null references events(id) on delete cascade,
  guest_id   text not null references guests(id) on delete cascade,
  item       text not null,
  note       text not null default '',
  quantity   integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists claims_event_idx on claims(event_id);

-- Guests never connect to the database directly. The server does, and it can
-- read and write every table. Turning on row-level security with no policies
-- blocks anyone using the public Supabase API keys from reading these tables.
alter table events enable row level security;
alter table guests enable row level security;
alter table claims enable row level security;

-- Party types, gift registry, and thank-you notes (added after the first version).
alter table events add column if not exists party_type text not null default 'other';
alter table events add column if not exists registry_enabled boolean not null default false;
alter table events add column if not exists registry_url text not null default '';
alter table events add column if not exists thank_you_enabled boolean not null default false;

create table if not exists gifts (
  id         text primary key,
  event_id   text not null references events(id) on delete cascade,
  name       text not null,
  url        text not null default '',
  claimed_by text references guests(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists gifts_event_idx on gifts(event_id);
alter table gifts enable row level security;

-- Holidays and Secret Santa (added after the party types).
alter table events add column if not exists holiday text not null default '';
alter table events add column if not exists secret_santa_enabled boolean not null default false;
alter table guests add column if not exists santa_recipient_id text references guests(id) on delete set null;
