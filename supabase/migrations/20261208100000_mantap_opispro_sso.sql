-- Mantap: Sign in with OPIS PRO.
--   mantap_portal_users.opispro_user_id → the OPIS PRO user ID (the ID token's sub),
--     saved at the person's first OPIS PRO sign-in; later sign-ins are matched by it.
--   mantap_opispro_handoffs → one-time codes (60 seconds) the app trades for its
--     session after OPIS PRO sends the person back. Only the code's hash is kept.
-- Only the Mantap Edge Functions (service role) read or write them.
alter table public.mantap_portal_users add column if not exists opispro_user_id text;
create unique index if not exists mantap_portal_users_opispro_user_id_key
  on public.mantap_portal_users (opispro_user_id) where opispro_user_id is not null;

create table if not exists public.mantap_opispro_handoffs (
  code_hash  text primary key,
  email      text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.mantap_opispro_handoffs enable row level security;
revoke all on public.mantap_opispro_handoffs from anon, authenticated;
