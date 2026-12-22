-- JobLevel: CV, istekler ve vakansiyalar.
-- schema.sql-den SONRA islədin: Supabase -> SQL Editor -> New query -> bu faylin hamisini yapisdirin -> Run.
-- Tekrar islatmek tehlukesizdir.

-- 1) Musterinin CV-si ve is istekleri (her musteriye bir setir)
create table if not exists public.job_profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  target_role  text,                         -- meselen: "Marketing manager"
  keywords     text,                         -- vergulle: "seo, google ads, content"
  locations    text,                         -- vergulle: "Warsaw, Poland, Berlin"
  remote_only  boolean not null default false,
  cv_text      text,                         -- CV-nin metni (PDF-den cixarilir ve ya yapisdirilir)
  updated_at   timestamptz not null default now()
);

alter table public.job_profiles enable row level security;

drop policy if exists "Own job profile: read" on public.job_profiles;
create policy "Own job profile: read" on public.job_profiles
  for select using (auth.uid() = user_id);

drop policy if exists "Own job profile: insert" on public.job_profiles;
create policy "Own job profile: insert" on public.job_profiles
  for insert with check (auth.uid() = user_id);

drop policy if exists "Own job profile: update" on public.job_profiles;
create policy "Own job profile: update" on public.job_profiles
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update on public.job_profiles to authenticated;

-- 2) Musteri ucun tapilan / elave olunan vakansiyalar
create table if not exists public.jobs (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade default auth.uid(),
  source        text not null default 'manual',   -- arbeitnow | manual
  external_id   text not null default gen_random_uuid()::text,
  title         text not null,
  company       text,
  location      text,
  remote        boolean,
  url           text,
  description   text,
  score         integer,                          -- uygunluq 0-100
  status        text not null default 'new'
                check (status in ('new','ready','applied','interview','rejected','skipped')),
  ai_result     jsonb,                            -- AI-in hazirladigi: mektub, CV bendleri, sebebler
  tailored_at   timestamptz,
  applied_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (user_id, source, external_id)
);

create index if not exists jobs_user_created on public.jobs (user_id, created_at desc);

alter table public.jobs enable row level security;

drop policy if exists "Own jobs: read" on public.jobs;
create policy "Own jobs: read" on public.jobs
  for select using (auth.uid() = user_id);

drop policy if exists "Own jobs: insert" on public.jobs;
create policy "Own jobs: insert" on public.jobs
  for insert with check (auth.uid() = user_id);

drop policy if exists "Own jobs: update" on public.jobs;
create policy "Own jobs: update" on public.jobs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Own jobs: delete" on public.jobs;
create policy "Own jobs: delete" on public.jobs
  for delete using (auth.uid() = user_id);

-- Musteri yalniz bu sutunlari ozu yaza biler. Uygunluq bali ve AI neticesini
-- yalniz server funksiyalari (Edge Functions) yazir.
revoke insert, update on public.jobs from authenticated;
grant select, delete on public.jobs to authenticated;
grant insert (title, company, location, url, description) on public.jobs to authenticated;
grant update (status, applied_at) on public.jobs to authenticated;

-- Server funksiyalari (find-jobs, prepare-application) service_role ile isleyir: ona tam icaze
grant select, insert, update, delete on public.job_profiles, public.jobs to service_role;
