-- Record photos saved to Supabase (used by the Stock and Rainfall screens in Mantap).
--
-- Photos are shrunk on the phone (800 px JPEG) and uploaded to the "port-photos" bucket;
-- the records keep their links. Stock records keep up to 5 links in "pictures"; "picture"
-- stays the first one (Plantation Operation shows it). Rainfall records keep 1 in "picture".
--
-- The bucket is public for reading, so a photo shows wherever its link is used (an <img>
-- cannot send a sign-in). File names carry a random id, so links cannot be guessed.
-- Only signed-in Plantation Operation / Mantap users (port_is_user) can add or change files.

alter table public.port_transactions add column if not exists pictures jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('port-photos', 'port-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists port_photos_read   on storage.objects;
drop policy if exists port_photos_insert on storage.objects;
drop policy if exists port_photos_update on storage.objects;
drop policy if exists port_photos_delete on storage.objects;

create policy port_photos_read on storage.objects for select to authenticated
    using (bucket_id = 'port-photos' and public.port_is_user());
create policy port_photos_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'port-photos' and public.port_is_user());
create policy port_photos_update on storage.objects for update to authenticated
    using (bucket_id = 'port-photos' and public.port_is_user())
    with check (bucket_id = 'port-photos' and public.port_is_user());
create policy port_photos_delete on storage.objects for delete to authenticated
    using (bucket_id = 'port-photos' and public.port_is_user());
