-- JobLevel: dünya üzrə axtarış, avtomatik müraciət, Gmail və müraciət tarixçəsi.
-- Sıra: schema.sql -> jobs.sql -> automatic-apply.sql -> BU FAYL.
-- Supabase -> SQL Editor -> New query -> hamısını yapışdırın -> Run. Təkrar işlətmək təhlükəsizdir.

-- =========================================================================
-- 1) İstifadəçinin CV-si və axtarış filtrləri
-- =========================================================================
alter table public.job_profiles
  add column if not exists applicant_name    text,                            -- e-poçt imzası üçün ad
  add column if not exists cv_file_name      text,
  add column if not exists cv_uploaded_at    timestamptz,
  add column if not exists worldwide         boolean not null default true,
  add column if not exists continents        text[]  not null default '{}',   -- AF, AS, EU, NA, SA, OC
  add column if not exists countries         text[]  not null default '{}',   -- ISO-2: PL, DE, US...
  add column if not exists cities            text,                            -- vergüllə: "Warsaw, Berlin"
  add column if not exists work_modes        text[]  not null default '{}',   -- remote, hybrid, onsite (boş = hamısı)
  add column if not exists languages         text[]  not null default '{}',   -- en, pl, de... (boş = hamısı)
  add column if not exists salary_min        integer,
  add column if not exists salary_max        integer,
  add column if not exists salary_currency   text,
  add column if not exists salary_period     text not null default 'year',   -- year | month
  add column if not exists seniority         text[]  not null default '{}',   -- junior, middle, senior
  add column if not exists employment_types  text[]  not null default '{}';   -- full_time, part_time

-- Köhnə tək-ölkə sütunu artıq lazım deyil: dünya üzrə axtarış üçün PL məcburiyyətini götürürük.
alter table public.job_profiles alter column country_code drop not null;
alter table public.job_profiles alter column country_code drop default;

do $$ begin
  alter table public.job_profiles add constraint job_profiles_min_score_range
    check (min_match_score between 0 and 100);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.job_profiles add constraint job_profiles_salary_period
    check (salary_period in ('year','month'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.job_profiles add constraint job_profiles_salary_range
    check (salary_min is null or salary_max is null or salary_min <= salary_max);
exception when duplicate_object then null; end $$;

-- CV yolu yalnız istifadəçinin öz qovluğunu göstərə bilər (başqasının CV-sini "oğurlamamaq" üçün).
do $$ begin
  alter table public.job_profiles add constraint job_profiles_cv_path_owner
    check (cv_storage_path is null or cv_storage_path like (user_id::text || '/%'));
exception when duplicate_object then null; end $$;

-- =========================================================================
-- 2) Vakansiyaların əlavə məlumatları
-- =========================================================================
alter table public.jobs
  add column if not exists country_code     text,
  add column if not exists work_mode        text,      -- remote | hybrid | onsite
  add column if not exists seniority        text,      -- junior | middle | senior
  add column if not exists employment_type  text,      -- full_time | part_time
  add column if not exists language         text,      -- vakansiya mətninin dili (en, pl, de...)
  add column if not exists salary_min       integer,
  add column if not exists salary_max       integer,
  add column if not exists salary_currency  text,
  add column if not exists apply_email      text,      -- elanda göstərilən müraciət e-poçtu
  add column if not exists dedupe_key       text,      -- "vəzifə|şirkət": eyni vakansiya fərqli mənbələrdə
  add column if not exists skills_matched   text[] not null default '{}';

create index if not exists jobs_user_dedupe on public.jobs (user_id, dedupe_key);

-- =========================================================================
-- 3) Müraciət tarixçəsi: statuslar
--    applied, pending, failed, captcha_skipped, needs_review, interview, rejected
-- =========================================================================
alter table public.application_attempts
  add column if not exists dedupe_key  text,
  add column if not exists recipient   text,             -- e-poçt kanalında: kimə göndərildi
  add column if not exists detail_code text,             -- paneldə 3 dilə tərcümə üçün: email_sent, dry_run...
  add column if not exists detail_args jsonb,            -- {platform, to, from, subject}
  add column if not exists updated_at  timestamptz not null default now();

update public.application_attempts set status = 'pending' where status = 'queued';
update public.application_attempts set status = 'needs_review' where status = 'blocked';

alter table public.application_attempts drop constraint if exists application_attempts_status_check;
alter table public.application_attempts add constraint application_attempts_status_check
  check (status in ('applied','pending','failed','captcha_skipped','needs_review','interview','rejected'));

-- Təkrar müraciət qadağası: eyni vakansiyaya (hətta fərqli mənbədən gəlsə belə) ikinci dəfə
-- uğurlu/gözləyən müraciət yazıla bilməz. Worker əvvəlcə yoxlayır, bu indeks isə son qoruyucudur.
create unique index if not exists application_attempts_no_duplicate
  on public.application_attempts (user_id, dedupe_key)
  where dedupe_key is not null and status in ('applied','pending','interview','rejected');

create index if not exists application_attempts_user_time
  on public.application_attempts (user_id, attempted_at desc);

-- İstifadəçi tarixçəni oxuyur (policy automatic-apply.sql-də var). Nəticəni (müsahibə / rədd)
-- yalnız bu funksiya ilə və yalnız göndərilmiş müraciət üçün dəyişə bilər.
create or replace function public.set_application_outcome(attempt_id uuid, new_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if new_status not in ('applied','interview','rejected') then
    raise exception 'invalid_status';
  end if;
  update public.application_attempts
     set status = new_status, updated_at = now()
   where id = attempt_id
     and user_id = auth.uid()
     and status in ('applied','interview','rejected');
  if not found then raise exception 'not_found'; end if;
  -- Vakansiya kartı və statistika da eyni statusu göstərsin
  update public.jobs j
     set status = new_status
    from public.application_attempts a
   where a.id = attempt_id and j.id = a.job_id and j.user_id = auth.uid();
end;
$$;
revoke all on function public.set_application_outcome(uuid, text) from public, anon;
grant execute on function public.set_application_outcome(uuid, text) to authenticated;

-- Panel üçün hazır görünüş: şirkət, vakansiya, ölkə, tarix. security_invoker = RLS işləyir.
create or replace view public.application_history
with (security_invoker = true) as
select a.id, a.job_id, a.channel, a.status, a.detail, a.recipient, a.external_reference,
       a.attempted_at, a.updated_at, a.detail_code, a.detail_args,
       j.title, j.company, j.country_code, j.location, j.url, j.source, j.score
  from public.application_attempts a
  join public.jobs j on j.id = a.job_id;
grant select on public.application_history to authenticated;

-- =========================================================================
-- 4) Gmail bağlantısı. Token-lər YALNIZ serverdə: istifadəçi cədvəli birbaşa oxuya bilməz.
-- =========================================================================
create table if not exists public.gmail_connections (
  user_id                 uuid primary key references auth.users(id) on delete cascade,
  google_email            text not null,
  refresh_token_encrypted text not null,     -- AES-GCM, açar: TOKEN_ENCRYPTION_KEY (server sirri)
  scope                   text,
  connected_at            timestamptz not null default now(),
  last_error              text
);
alter table public.gmail_connections enable row level security;
revoke all on public.gmail_connections from anon, authenticated;
grant select, insert, update, delete on public.gmail_connections to service_role;

-- OAuth "state" (CSRF qorunması), 10 dəqiqə etibarlıdır.
create table if not exists public.oauth_states (
  state       text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now()
);
alter table public.oauth_states enable row level security;
revoke all on public.oauth_states from anon, authenticated;
grant select, insert, delete on public.oauth_states to service_role;

-- İstifadəçi yalnız "qoşulub/qoşulmayıb" və e-poçt ünvanını görür, token-i yox.
create or replace function public.gmail_status()
returns table (google_email text, connected_at timestamptz, last_error text)
language sql
stable
security definer
set search_path = public
as $$
  select g.google_email, g.connected_at, g.last_error
    from public.gmail_connections g
   where g.user_id = auth.uid();
$$;
revoke all on function public.gmail_status() from public, anon;
grant execute on function public.gmail_status() to authenticated;

-- =========================================================================
-- 5) CV faylları: istifadəçi köhnə CV-ni yalnız yenisi yükləndikdən sonra silə bilər
--    (panel əvvəl yeni faylı yükləyir, profili yeniləyir, sonra köhnəni silir).
-- =========================================================================
drop policy if exists "CV owner can delete" on storage.objects;
create policy "CV owner can delete" on storage.objects
for delete to authenticated
using (bucket_id = 'candidate-cvs' and (storage.foldername(name))[1] = auth.uid()::text);

grant select, insert, update, delete on public.job_profiles, public.jobs to service_role;
grant select, insert, update on public.application_attempts to service_role;

-- =========================================================================
-- 6) Worker vəziyyəti: panel "işləyir / son yoxlama / göndərən ünvan" göstərir.
--    Yalnız worker (service role) yazır; istifadəçi yalnız öz sətrini oxuyur. Sirr saxlanmır.
-- =========================================================================
create table if not exists public.worker_status (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  sender_email       text,                 -- məktubların göndərildiyi Gmail ünvanı
  send_mode          text check (send_mode in ('smtp', 'oauth', 'none')),
  dry_run            boolean not null default true,
  last_run_at        timestamptz,
  last_search_at     timestamptz,
  last_search_added  integer,
  last_error         text,                 -- kod: smtp_auth, search_failed ...
  updated_at         timestamptz not null default now()
);
alter table public.worker_status enable row level security;
revoke all on public.worker_status from anon, authenticated;
grant select on public.worker_status to authenticated;
grant select, insert, update, delete on public.worker_status to service_role;
drop policy if exists "worker_status own" on public.worker_status;
create policy "worker_status own" on public.worker_status
for select to authenticated using (user_id = auth.uid());

-- "+ Vakansiya əlavə et": istifadəçi müraciət e-poçtunu özü yaza bilir (uyğunluq faizini yenə server yazır)
grant insert (apply_email) on public.jobs to authenticated;
