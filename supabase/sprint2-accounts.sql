-- Release 2, Sprint 2: accounts. Paste all of this into Supabase → SQL Editor → Run.
-- Safe to run again (it replaces what it creates).

-- 1. One profile per account: unique display name (case and outer spaces ignored).
create table if not exists public.profiles (
  user_id      uuid primary key references auth.users on delete cascade,
  display_name text not null,
  name_key     text not null unique,
  email        text not null,
  created_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for select using (auth.uid() = user_id);

-- 2. Register screen check: is the name or email taken, are 10 accounts already used?
create or replace function public.check_signup(p_name text, p_email text)
returns json language sql stable security definer set search_path = public, auth as $$
  select json_build_object(
    'name_taken',  exists (select 1 from public.profiles where name_key = lower(btrim(p_name))),
    'email_taken', exists (select 1 from auth.users where lower(email) = lower(btrim(p_email))),
    'full',        (select count(*) from auth.users) >= 10
  );
$$;
revoke all on function public.check_signup(text, text) from public;
grant execute on function public.check_signup(text, text) to anon, authenticated;

-- 3. Every new account gets its profile. A taken name, a bad name or an 11th account stops the sign-up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare n text := btrim(coalesce(new.raw_user_meta_data ->> 'display_name', ''));
begin
  if (select count(*) from auth.users) > 10 then raise exception 'USER_LIMIT'; end if;
  if char_length(n) < 2 or char_length(n) > 20 then raise exception 'NAME_INVALID'; end if;
  insert into public.profiles (user_id, display_name, name_key, email)
  values (new.id, n, lower(n), lower(new.email));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
