-- Mantap User Setting: which mobile modules (Stock items, Rainfall, Machinery) a person
-- may open in the Mantap mobile view. Used for people who have a Plantation Operation
-- account (they get no separate worker login). null = not set: everything, as before.
alter table public.mantap_portal_users add column if not exists mobile_permissions jsonb;
