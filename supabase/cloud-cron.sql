-- JobLevel BULUD cron: hər 10 dəqiqədən bir auto-run funksiyasını çağırır (kompüter lazım deyil).
-- BULUD-QURASDIR.cmd bu faylı __PROJECT_URL__ və __CRON_SECRET__ dəyərləri ilə doldurur
-- və supabase/cloud-cron.READY.sql kimi yazır. Siz yalnız READY faylını SQL Editor-a yapışdırıb Run edirsiniz.
-- Təkrar işlətmək təhlükəsizdir.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Sirlər Vault-da (şifrəli) saxlanır, cron əmrində açıq yazılmır
do $$
begin
  delete from vault.secrets where name in ('joblevel_project_url', 'joblevel_cron_secret');
  perform vault.create_secret('__PROJECT_URL__', 'joblevel_project_url');
  perform vault.create_secret('__CRON_SECRET__', 'joblevel_cron_secret');
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'joblevel-auto-run';

select cron.schedule(
  'joblevel-auto-run',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'joblevel_project_url') || '/functions/v1/auto-run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'joblevel_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- Yoxlamaq üçün (istəyə görə):
--   select * from cron.job_run_details order by start_time desc limit 5;
--   select * from public.worker_status;
-- Dayandırmaq üçün:
--   select cron.unschedule('joblevel-auto-run');
