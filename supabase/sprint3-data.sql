-- Release 2, Sprint 3: each person's meal data in the cloud. Safe to run again.
-- Same four lists as the Release 1 phone storage. Each row keeps the app's record as-is in "data".

do $$
declare t text;
begin
  foreach t in array array['entries', 'foods', 'plans', 'settings'] loop
    execute format($f$
      create table if not exists public.%1$I (
        user_id    uuid not null default auth.uid() references auth.users on delete cascade,
        id         text not null,
        data       jsonb not null,
        updated_at timestamptz not null default now(),
        primary key (user_id, id)
      )$f$, t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    -- A person can only read and change their own rows.
    execute format($f$create policy "own rows" on public.%I for all to authenticated
      using (auth.uid() = user_id) with check (auth.uid() = user_id)$f$, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Photos: a private bucket. Each person's files sit in a folder named after their user id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

drop policy if exists "own photos" on storage.objects;
create policy "own photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
