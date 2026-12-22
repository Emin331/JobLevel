-- JobLevel: lazımsız vakansiyaların avtomatik silinməsi. sources.sql-dən SONRA işlədin. Təkrar işlətmək təhlükəsizdir.
-- Müraciət edilmiş vakansiyalar (göndərilib, göndərilir, müsahibə, rədd cavabı) HEÇ VAXT avtomatik silinmir.

-- Silinmiş vakansiyaların izi: növbəti axtarış onu yenidən gətirməsin və təkrar müraciət olmasın. Mətn saxlanmır.
create table if not exists public.dismissed_jobs (
  user_id     uuid not null references auth.users(id) on delete cascade,
  source      text not null,
  external_id text not null,
  dedupe_key  text,
  until       timestamptz,                 -- null = həmişəlik (müraciət edilmişdi)
  primary key (user_id, source, external_id)
);
create index if not exists dismissed_jobs_key on public.dismissed_jobs (user_id, dedupe_key);
alter table public.dismissed_jobs enable row level security;
revoke all on public.dismissed_jobs from anon, authenticated;
grant select, insert, update, delete on public.dismissed_jobs to service_role;

create or replace function public.job_was_applied(j public.jobs) returns boolean
language sql stable security definer set search_path = public as $$
  select j.status in ('applied','interview') or j.applied_at is not null or exists (
    select 1 from public.application_attempts a
     where a.job_id = j.id and a.status in ('applied','pending','interview','rejected'));
$$;
revoke all on function public.job_was_applied(public.jobs) from public, anon, authenticated;

-- Silinəndə (avtomatik və ya paneldəki ✕ ilə) iz qalır
create or replace function public.remember_deleted_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('joblevel.forget', true), '') = 'on' then return old; end if;
  insert into public.dismissed_jobs (user_id, source, external_id, dedupe_key, until)
  select old.user_id, old.source, old.external_id, old.dedupe_key,
         case when public.job_was_applied(old) then null else now() + interval '90 days' end
   where exists (select 1 from auth.users u where u.id = old.user_id)      -- hesab silinirsə, iz də lazım deyil
  on conflict (user_id, source, external_id) do update set dedupe_key = excluded.dedupe_key, until = excluded.until;
  return old;
end $$;
drop trigger if exists jobs_remember_deleted on public.jobs;
create trigger jobs_remember_deleted before delete on public.jobs for each row execute function public.remember_deleted_job();

-- Silinmiş vakansiya axtarışla geri qayıtmır. Əl ilə əlavə edilən həmişə qəbul olunur.
create or replace function public.skip_dismissed_job() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source <> 'manual' and exists (
    select 1 from public.dismissed_jobs d
     where d.user_id = new.user_id and (d.until is null or d.until > now())
       and ((d.source = new.source and d.external_id = new.external_id) or d.dedupe_key = new.dedupe_key)
  ) then return null; end if;
  return new;
end $$;
drop trigger if exists jobs_skip_dismissed on public.jobs;
create trigger jobs_skip_dismissed before insert on public.jobs for each row execute function public.skip_dismissed_job();

-- Təmizləmə: auto-run hər dövrdə çağırır. Qaytarır: neçə vakansiya silindi.
create or replace function public.cleanup_jobs(p_user uuid, p_days integer default 30) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; m integer; v_min integer;
begin
  select min_match_score into v_min from public.job_profiles where user_id = p_user;
  -- 1) Vaxtı bitmiş, "keçildi", namizədin özü rədd etdiyi, köhnə və müraciət edilməmiş
  delete from public.jobs j
   where j.user_id = p_user and not public.job_was_applied(j)
     and (j.expired_at is not null or j.status in ('skipped','rejected') or j.created_at < now() - make_interval(days => greatest(p_days, 1)));
  get diagnostics n = row_count;
  -- 2) Faizi minimumdan aşağı olan. İz qalmır: minimumu endirsəniz, yenidən tapıla bilsin. Əl ilə əlavə edilənlərə toxunulmur.
  perform set_config('joblevel.forget', 'on', true);
  delete from public.jobs j
   where j.user_id = p_user and j.source <> 'manual' and j.score < v_min and not public.job_was_applied(j);
  get diagnostics m = row_count;
  perform set_config('joblevel.forget', '', true);
  delete from public.dismissed_jobs where user_id = p_user and until < now();
  return n + m;
end $$;
revoke all on function public.cleanup_jobs(uuid, integer) from public, anon, authenticated;
grant execute on function public.cleanup_jobs(uuid, integer) to service_role;
