-- Release 2, Sprint 4: AI uses per person per day (Bangkok date). Safe to run again.
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day     date not null,
  count   int  not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
drop policy if exists "see own usage" on public.ai_usage;
-- People can read their own counter; only the server function (service role) changes it.
create policy "see own usage" on public.ai_usage for select to authenticated using (auth.uid() = user_id);
grant select on public.ai_usage to authenticated;

-- Count one successful AI answer. Returns the new count, or null when the day's limit is already used.
create or replace function public.ai_use(p_user uuid, p_day date, p_limit int)
returns int language sql security definer set search_path = public as $$
  insert into public.ai_usage as u (user_id, day, count) values (p_user, p_day, 1)
  on conflict (user_id, day) do update set count = u.count + 1 where u.count < p_limit
  returning count;
$$;
revoke all on function public.ai_use(uuid, date, int) from public, anon, authenticated;
grant execute on function public.ai_use(uuid, date, int) to service_role;

-- Old counters are not needed after a month.
create extension if not exists pg_cron;
select cron.unschedule('ai-usage-cleanup') where exists (select 1 from cron.job where jobname = 'ai-usage-cleanup');
select cron.schedule('ai-usage-cleanup', '30 20 * * *', $$delete from public.ai_usage where day < current_date - 31$$);
