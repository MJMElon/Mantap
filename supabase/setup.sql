-- Mantap: run this once in the STOCK Supabase project → SQL Editor → Run.
-- Safe to run again (it only adds what is missing).

-- Wrong-password lockout (5 tries → 15 minutes)
create table if not exists public.mantap_login_attempts (
  email text primary key,
  fails integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.mantap_login_attempts enable row level security;
revoke all on public.mantap_login_attempts from anon, authenticated;

-- Who may use the Worker Portal (web / mobile)
create table if not exists public.mantap_portal_users (
  email text primary key check (email = lower(email)),
  name text not null default '',
  intranet_user_id uuid,
  web_access boolean not null default false,
  mobile_access boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mantap_portal_users enable row level security;
revoke all on public.mantap_portal_users from anon, authenticated;

-- Sign in with OPIS PRO: the linked OPIS PRO user ID, and one-time handoff codes
alter table public.mantap_portal_users add column if not exists opispro_user_id text;
create unique index if not exists mantap_portal_users_opispro_user_id_key
  on public.mantap_portal_users (opispro_user_id) where opispro_user_id is not null;
-- Mobile modules of a person with a Plantation Operation account (20261210100000)
alter table public.mantap_portal_users add column if not exists mobile_permissions jsonb;
create table if not exists public.mantap_opispro_handoffs (
  code_hash text primary key,
  email text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.mantap_opispro_handoffs enable row level security;
revoke all on public.mantap_opispro_handoffs from anon, authenticated;

-- Stay signed in: device keys (only the hash), deleted at Sign out
create table if not exists public.mantap_device_tokens (
  token_hash text primary key,
  email text not null,
  kind text not null check (kind in ('worker', 'portal')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index if not exists mantap_device_tokens_email_idx on public.mantap_device_tokens (email);
alter table public.mantap_device_tokens enable row level security;
revoke all on public.mantap_device_tokens from anon, authenticated;

-- First Worker Portal web admin: change to your MJM Intranet email and name
insert into public.mantap_portal_users (email, name, web_access)
values ('coco.lau@puigroups.com', 'Coco Lau', true)
on conflict (email) do update set web_access = true;
