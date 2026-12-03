-- Optional, run after sprint2-accounts.sql (Database → Extensions: pg_cron must be allowed).
-- 4. Accounts never confirmed are removed after 7 days, so the name and email are free again.
create extension if not exists pg_cron;
select cron.unschedule('delete-unconfirmed') where exists (select 1 from cron.job where jobname = 'delete-unconfirmed');
select cron.schedule('delete-unconfirmed', '0 20 * * *',  -- 03:00 Bangkok
  $$delete from auth.users where email_confirmed_at is null and created_at < now() - interval '7 days'$$);
