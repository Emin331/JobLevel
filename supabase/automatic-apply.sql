
-- JobLevel Automatic Apply: migration.
-- Run after schema.sql and jobs.sql in Supabase SQL Editor.
-- Stores the ORIGINAL PDF and explicit user-approved automation settings.
alter table public.job_profiles
  add column if not exists cv_storage_path text,
  add column if not exists auto_apply_enabled boolean not null default false,
  add column if not exists min_match_score integer not null default 70,
  add column if not exists country_code text not null default 'PL';

create table if not exists public.application_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  channel text not null check (channel in ('platform','email')),
  status text not null check (status in ('queued','applied','captcha_skipped','blocked','failed','needs_review')),
  detail text,
  external_reference text,
  attempted_at timestamptz not null default now(),
  unique(user_id, job_id, channel)
);
alter table public.application_attempts enable row level security;
drop policy if exists "Own application attempts: read" on public.application_attempts;
create policy "Own application attempts: read" on public.application_attempts
  for select using (auth.uid() = user_id);
grant select on public.application_attempts to authenticated;
grant select, insert, update on public.application_attempts to service_role;

-- Private bucket: users can upload/read only their own original CV PDF.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('candidate-cvs', 'candidate-cvs', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "CV owner can upload" on storage.objects;
create policy "CV owner can upload" on storage.objects
for insert to authenticated
with check (bucket_id = 'candidate-cvs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "CV owner can read" on storage.objects;
create policy "CV owner can read" on storage.objects
for select to authenticated
using (bucket_id = 'candidate-cvs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "CV owner can update" on storage.objects;
create policy "CV owner can update" on storage.objects
for update to authenticated
using (bucket_id = 'candidate-cvs' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'candidate-cvs' and (storage.foldername(name))[1] = auth.uid()::text);
