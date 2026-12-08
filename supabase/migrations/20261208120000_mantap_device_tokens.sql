-- Mantap: stay signed in. Each sign-in gives the phone a device key; when the
-- phone's Supabase session runs out, mantap-worker-auth ('resume') trades the key
-- for a new session after checking the person is still allowed.
--   kind 'worker' → a worker (User ID + password); 'portal' → a person in User Setting
--   (MJM Intranet / OPIS PRO sign-in). Only the key's hash is kept.
-- Sign out deletes the key. Only the Mantap Edge Functions (service role) use it.
create table if not exists public.mantap_device_tokens (
  token_hash   text primary key,
  email        text not null,
  kind         text not null check (kind in ('worker', 'portal')),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index if not exists mantap_device_tokens_email_idx on public.mantap_device_tokens (email);
alter table public.mantap_device_tokens enable row level security;
revoke all on public.mantap_device_tokens from anon, authenticated;
