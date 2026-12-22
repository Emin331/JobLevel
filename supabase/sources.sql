-- JobLevel: Qlobal vakansiya mənbələri (Global Job Sources Engine).
-- Sıra: schema.sql -> jobs.sql -> automatic-apply.sql -> worldwide.sql -> BU FAYL. Təkrar işlətmək təhlükəsizdir.
--
-- Status:  automatic = rəsmi API/RSS var və icazəlidir | manual = yalnız link, müraciət istifadəçidədir
--          pending_review = hələ təsdiqlənməyib | unavailable = sayt işləmir
-- verified = sayt açılıb və vakansiya yayımladığı görülüb. enabled = hazırda yığılır.

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;
grant select, insert, delete on public.app_admins to service_role;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.app_admins where user_id = auth.uid()) $$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

create table if not exists public.job_sources (
  id               bigint generated always as identity primary key,
  domain           text not null unique,
  name             text not null,
  url              text not null,
  countries        text[] not null default '{}',     -- ISO-2; boş = bütün dünya
  continents       text[] not null default '{}',
  status           text not null default 'pending_review'
                   check (status in ('automatic','manual','pending_review','unavailable')),
  verified         boolean not null default false,
  enabled          boolean not null default false,
  discovered       boolean not null default false,   -- siyahıda yox idi, sonradan tapılıb
  feed_type        text check (feed_type in ('api','rss')),
  adapter          text,
  feed_url         text,
  config           jsonb not null default '{}',
  note             text,
  sync_every_min   integer not null default 360 check (sync_every_min >= 60),
  health           text not null default 'unknown' check (health in ('unknown','ok','degraded','down')),
  fail_count       integer not null default 0,
  next_sync_at     timestamptz not null default now(),
  last_sync_at     timestamptz,
  last_ok_at       timestamptz,
  last_error       text,
  last_checked_at  timestamptz,
  jobs_active      integer not null default 0,
  created_at       timestamptz not null default now(),
  -- Yoxlanılmamış və ya feed-i olmayan sayt "avtomatik" işləyə bilməz
  constraint job_sources_enabled_ok check (not enabled or (status = 'automatic' and verified and feed_url is not null and adapter is not null))
);
alter table public.job_sources enable row level security;
revoke all on public.job_sources from anon, authenticated;
grant select on public.job_sources to authenticated;
grant select, insert, update, delete on public.job_sources to service_role;
drop policy if exists "job_sources read" on public.job_sources;
create policy "job_sources read" on public.job_sources for select to authenticated using (true);

create table if not exists public.source_sync_runs (
  id          bigint generated always as identity primary key,
  source_id   bigint not null references public.job_sources(id) on delete cascade,
  started_at  timestamptz not null default now(),
  ms          integer,
  ok          boolean not null,
  attempts    integer not null default 1,
  fetched     integer not null default 0,
  added       integer not null default 0,
  error       text
);
create index if not exists source_sync_runs_time on public.source_sync_runs (source_id, started_at desc);
alter table public.source_sync_runs enable row level security;
revoke all on public.source_sync_runs from anon, authenticated;
grant select on public.source_sync_runs to authenticated;
grant select, insert, update, delete on public.source_sync_runs to service_role;
drop policy if exists "sync runs admin" on public.source_sync_runs;
create policy "sync runs admin" on public.source_sync_runs for select to authenticated using (public.is_admin());

-- Bütün mənbələrdən yığılan vakansiyalar (vahid JobLevel formatı, hamı üçün ortaq hovuz)
create table if not exists public.source_jobs (
  id               bigint generated always as identity primary key,
  source_id        bigint not null references public.job_sources(id) on delete cascade,
  external_id      text not null,
  title            text not null,
  company          text,
  url              text not null,
  description      text,
  tags             text[] not null default '{}',
  country_code     text,
  location         text,
  geo              text[] not null default '{}',     -- remote iş hansı ölkə/bölgələrə açıqdır
  work_mode        text,
  employment_type  text,
  category         text not null default 'other',
  salary_min       integer,
  salary_max       integer,
  salary_currency  text,
  apply_email      text,
  posted_at        timestamptz,
  expires_at       timestamptz,
  dedupe_key       text,
  duplicate_of     bigint references public.source_jobs(id) on delete set null,
  active           boolean not null default true,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  unique (source_id, external_id)
);
create index if not exists source_jobs_dedupe on public.source_jobs (dedupe_key) where active;
create index if not exists source_jobs_country on public.source_jobs (country_code) where active;
create index if not exists source_jobs_dup on public.source_jobs (duplicate_of) where duplicate_of is not null;
alter table public.source_jobs enable row level security;
revoke all on public.source_jobs from anon, authenticated;
grant select, insert, update, delete on public.source_jobs to service_role;

alter table public.jobs add column if not exists expired_at timestamptz;     -- elanın vaxtı bitib
alter table public.worker_status add column if not exists pool_cursor bigint not null default 0,
  add column if not exists pool_key text;

-- Növbəti yenilənməli mənbəni "götürür" (iki çağırış eyni mənbəni götürə bilməz).
-- Yalnız istifadəçilərin seçdiyi ölkələrin mənbələri; Worldwide = hamısı.
create or replace function public.claim_due_source() returns setof public.job_sources
language sql security definer set search_path = '' as $$
  update public.job_sources s set next_sync_at = now() + interval '30 minutes'
  where s.id = (
    select x.id from public.job_sources x
    where x.enabled and x.next_sync_at <= now()
      and (x.countries = '{}' or exists (
        select 1 from public.job_profiles p
        where (p.worldwide and p.countries = '{}' and p.continents = '{}')
           or p.countries && x.countries or p.continents && x.continents
           or (p.countries = '{}' and p.continents = '{}')))
    order by x.next_sync_at limit 1 for update skip locked)
  returning s.*;
$$;

-- Vakansiyaları yazır: yeni -> əlavə, köhnə -> yenilə, eyni vəzifə+şirkət başqa mənbədə varsa -> birləşdir
create or replace function public.ingest_source_jobs(p_source bigint, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n_new integer; n_all integer;
begin
  with r as (
    select distinct on (x.external_id) x.* from jsonb_to_recordset(p_rows) as x(
      external_id text, title text, company text, url text, description text, tags text[], country_code text,
      location text, geo text[], work_mode text, employment_type text, category text, salary_min integer,
      salary_max integer, salary_currency text, apply_email text, posted_at timestamptz, expires_at timestamptz, dedupe_key text)
  ), up as (
    insert into public.source_jobs as j (source_id, external_id, title, company, url, description, tags, country_code, location,
      geo, work_mode, employment_type, category, salary_min, salary_max, salary_currency, apply_email, posted_at, expires_at, dedupe_key)
    select p_source, r.external_id, r.title, r.company, r.url, r.description, coalesce(r.tags,'{}'), r.country_code, r.location,
      coalesce(r.geo,'{}'), r.work_mode, r.employment_type, coalesce(r.category,'other'), r.salary_min, r.salary_max,
      r.salary_currency, r.apply_email, r.posted_at, r.expires_at, r.dedupe_key
    from r where r.expires_at is null or r.expires_at > now()
    on conflict (source_id, external_id) do update set last_seen_at = now(), active = true, title = excluded.title,
      company = excluded.company, description = excluded.description, expires_at = excluded.expires_at,
      salary_min = excluded.salary_min, salary_max = excluded.salary_max, apply_email = excluded.apply_email
    returning (xmax = 0) as is_new
  ) select count(*) filter (where is_new), count(*) into n_new, n_all from up;

  update public.source_jobs j set duplicate_of = k.id
  from (select dedupe_key, coalesce(country_code,'') cc, min(id) id from public.source_jobs
        where active and duplicate_of is null and dedupe_key not like '%|' and dedupe_key not like '|%'
        group by 1, 2 having count(*) > 1) k
  where j.dedupe_key = k.dedupe_key and coalesce(j.country_code,'') = k.cc and j.id > k.id and j.duplicate_of is null and j.active;

  update public.job_sources set jobs_active =
    (select count(*) from public.source_jobs where source_id = p_source and active) where id = p_source;
  return jsonb_build_object('added', n_new, 'seen', n_all);
end $$;

-- Vaxtı bitmiş və ya 21 gündür mənbədə görünməyən vakansiyalar deaktiv, 60 gündən köhnə deaktivlər silinir
create or replace function public.expire_source_jobs() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.source_jobs set active = false
  where active and (expires_at < now() or last_seen_at < now() - interval '21 days');
  get diagnostics n = row_count;
  update public.jobs j set expired_at = now()
  from public.source_jobs s join public.job_sources d on d.id = s.source_id
  where j.expired_at is null and not s.active and j.source = d.domain and j.external_id = s.external_id
    and j.status in ('new','ready');
  delete from public.source_jobs where not active and last_seen_at < now() - interval '60 days';
  delete from public.source_sync_runs where started_at < now() - interval '60 days';
  update public.job_sources d set jobs_active =
    (select count(*) from public.source_jobs s where s.source_id = d.id and s.active) where d.jobs_active > 0;
  return n;
end $$;

-- Bir istifadəçi üçün hovuzdan namizədlər. p_regex: vəzifənin bütün dillərdəki yazılışları
create or replace function public.pool_candidates(p_cursor bigint, p_regex text, p_countries text[], p_remote_only boolean, p_limit integer)
returns table (id bigint, domain text, external_id text, title text, company text, url text, description text, tags text[],
  country_code text, location text, geo text[], work_mode text, employment_type text, salary_min integer, salary_max integer,
  salary_currency text, apply_email text, posted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select j.id, s.domain, j.external_id, j.title, j.company, j.url, j.description, j.tags, j.country_code, j.location, j.geo,
    j.work_mode, j.employment_type, j.salary_min, j.salary_max, j.salary_currency, j.apply_email, j.posted_at
  from public.source_jobs j join public.job_sources s on s.id = j.source_id
  where j.id > p_cursor and j.active and j.duplicate_of is null
    and (not p_remote_only or j.work_mode = 'remote')
    and (p_countries = '{}' or j.country_code = any (p_countries) or j.work_mode = 'remote')
    and j.title ~* p_regex
  order by j.id limit p_limit;
$$;

-- Admin: ölkə üzrə vakansiya və mənbə sayı
create or replace function public.source_country_stats()
returns table (country_code text, sources bigint, automatic bigint, jobs bigint)
language sql stable security definer set search_path = '' as $$
  with s as (select unnest(countries) c, count(*) n, count(*) filter (where enabled) a from public.job_sources group by 1),
       j as (select country_code c, count(*) n from public.source_jobs where active and duplicate_of is null and country_code is not null group by 1)
  select coalesce(s.c, j.c), coalesce(s.n,0), coalesce(s.a,0), coalesce(j.n,0) from s full join j on j.c = s.c
  where public.is_admin() order by 4 desc, 1;
$$;

revoke all on function public.claim_due_source(), public.ingest_source_jobs(bigint, jsonb), public.expire_source_jobs(),
  public.pool_candidates(bigint, text, text[], boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_due_source(), public.ingest_source_jobs(bigint, jsonb), public.expire_source_jobs(),
  public.pool_candidates(bigint, text, text[], boolean, integer) to service_role;
revoke all on function public.source_country_stats() from public, anon;
grant execute on function public.source_country_stats() to authenticated;

-- Mənbə kataloqu (hər sayt 21 dek 2026-da yoxlanılıb). Mövcud sətirlər dəyişdirilmir.
insert into public.job_sources (domain,name,url,countries,continents,status,verified,enabled,feed_type,adapter,feed_url,config,note,discovered) values
('duapune.com','duapune.com','https://www.duapune.com','{AL}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('njoftime.com','njoftime.com','https://www.njoftime.com','{AL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('linkedin.com','linkedin.com','https://www.linkedin.com','{AL,US,AD,AO,AG,AR,AZ,BS,BD,BB,BY,BZ,BJ,AE,BO,BG,BA,BW,BR,BN,BF,BI,BT,ZA,KR,SS,CZ,CL,CN,DK,DM,DO,ET,EC,GQ,ER,AM,EE,SZ,DZ,FJ,PH,FI,GE,IN,HN,HK,HR,ID,JO,IQ,IE,IS,ES,IL,SE,CH,IT,CV,KH,CM,CA,KE,CY,KI,CO,KM,XK,CR,CI,CU,KW,GA,GM,GH,GY,KZ,QA,KG,GD,GT,GW,LA,LV,LS,LI,LT,LB,LY,LU,HU,MG,MO,MK,MW,MY,MV,MT,MH,MU,MX,MA,CF,FM,EG,MD,MC,MN,ME,MZ,MM,NA,NR,NP,NL,NG,NI,NO,OM,UZ,PK,PW,PA,PG,PY,PE,PL,PT,PR,RW,RO,SV,WS,SM,ST,SN,KN,LC,VC,RS,SC,SA,SG,SK,SI,SB,SR,SY,LK,TJ,TH,TZ,TW,TG,TO,TT,TN,TV,TR,TM,UA,UG,UY,VU,VA,VE,VN,JM,JP,NZ,GR,ZM,ZW}','{EU,NA,AF,SA,AS,OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('stepstone.de','stepstone.de','https://www.stepstone.de','{DE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('arbeitsagentur.de','arbeitsagentur.de','https://www.arbeitsagentur.de','{DE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.de','indeed.de','https://www.indeed.de','{DE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('xing.com','xing.com','https://www.xing.com','{DE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobware.de','jobware.de','https://www.jobware.de','{DE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('indeed.com','indeed.com','https://www.indeed.com','{US,AG,BZ,CZ,DM,GY,PR,SM,SR,JP}','{NA,EU,SA,AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('ziprecruiter.com','ziprecruiter.com','https://www.ziprecruiter.com','{US}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('glassdoor.com','glassdoor.com','https://www.glassdoor.com','{US}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('usajobs.gov','usajobs.gov','https://www.usajobs.gov','{US}','{NA}','manual',true,false,null,null,null,'{}','Rəsmi API var, pulsuz açar lazımdır (developer.usajobs.gov)',false),
('monster.com','monster.com','https://www.monster.com','{US}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('treball.ad','treball.ad','https://www.treball.ad','{AD}','{EU}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: DEPTH_ZERO_SELF_SIGNED_CERT',false),
('infojobs.net','infojobs.net','https://www.infojobs.net','{AD,ES}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emprego.co.ao','emprego.co.ao','https://emprego.co.ao','{AO}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('jobartis.com','jobartis.com','https://www.jobartis.com','{AO,BJ,BF,CD,CI,GA,TG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('caribbeanjobs.com','caribbeanjobs.com','https://www.caribbeanjobs.com','{AG,BS,BB,BZ,DM,GY,GD,KN,LC,VC,TT,JM}','{NA,SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('bumeran.com.ar','bumeran.com.ar','https://bumeran.com.ar','{AR}','{SA}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('computrabajo.com.ar','computrabajo.com.ar','https://computrabajo.com.ar','{AR}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('zonajobs.com.ar','zonajobs.com.ar','https://zonajobs.com.ar','{AR}','{SA}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('seek.com.au','seek.com.au','https://seek.com.au','{AU}','{OC}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('careerone.com.au','careerone.com.au','https://careerone.com.au','{AU}','{OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('workforceaustralia.gov.au','workforceaustralia.gov.au','https://workforceaustralia.gov.au','{AU}','{OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.com.au','indeed.com.au','https://indeed.com.au','{AU}','{OC}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jora.com','jora.com','https://www.jora.com','{AU}','{OC}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('karriere.at','karriere.at','https://www.karriere.at','{AT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('stepstone.at','stepstone.at','https://www.stepstone.at','{AT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ams.at','ams.at','https://www.ams.at','{AT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.at','indeed.at','https://indeed.at','{AT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('boss.az','boss.az','https://boss.az','{AZ}','{AS}','manual',true,false,null,null,null,'{}','Qaydaları avtomatik girişi qadağan edir. Paneldəki "JobLevel-ə at" düyməsi ilə əlavə edin',false),
('jobsearch.az','jobsearch.az','https://www.jobsearch.az','{AZ}','{AS}','manual',true,false,null,null,null,'{}','AZ-SAYTLAR.cmd elanları e-poçtu ilə birgə yığır',false),
('hellojob.az','hellojob.az','https://www.hellojob.az','{AZ}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('rabota.az','rabota.az','https://www.rabota.az','{AZ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('bahamaslocal.com','bahamaslocal.com','https://www.bahamaslocal.com','{BS}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('bdjobs.com','bdjobs.com','https://bdjobs.com','{BD}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('chakri.com','chakri.com','https://chakri.com','{BD}','{AS}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 523',false),
('jobsbarbados.com','jobsbarbados.com','https://jobsbarbados.com','{BB}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('praca.by','praca.by','https://praca.by','{BY}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('rabota.by','rabota.by','https://www.rabota.by','{BY}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('gorodrabot.by','gorodrabot.by','https://www.gorodrabot.by','{BY}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('vdab.be','vdab.be','https://www.vdab.be','{BE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('actiris.brussels','actiris.brussels','https://www.actiris.brussels','{BE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('leforem.be','leforem.be','https://www.leforem.be','{BE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('stepstone.be','stepstone.be','https://www.stepstone.be','{BE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobat.be','jobat.be','https://www.jobat.be','{BE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emploi.bj','emploi.bj','https://www.emploi.bj','{BJ}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('bahrain.bh','bahrain.bh','https://www.bahrain.bh','{BH}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('gulftalent.com','gulftalent.com','https://www.gulftalent.com','{BH,AE,IQ,KW,QA,OM,SA}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('bayt.com','bayt.com','https://www.bayt.com','{BH,AE,DZ,PS,JO,IQ,KW,QA,LB,LY,EG,OM,SA,SY}','{AS,AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('naukrigulf.com','naukrigulf.com','https://www.naukrigulf.com','{BH,AE,KW,QA,OM,SA}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('dubizzle.com','dubizzle.com','https://www.dubizzle.com','{AE}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('gov.uk/find-a-job','gov.uk/find-a-job','https://gov.uk/find-a-job','{GB}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('reed.co.uk','reed.co.uk','https://reed.co.uk','{GB}','{EU}','manual',false,false,null,null,null,'{}','Rəsmi API var, pulsuz açar lazımdır (reed.co.uk/developers)',false),
('totaljobs.com','totaljobs.com','https://www.totaljobs.com','{GB}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('cv-library.co.uk','cv-library.co.uk','https://cv-library.co.uk','{GB}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('indeed.co.uk','indeed.co.uk','https://indeed.co.uk','{GB}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('nhsjobs.com','nhsjobs.com','https://www.nhsjobs.com','{GB}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('trabajopolis.bo','trabajopolis.bo','https://www.trabajopolis.bo','{BO}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.bo','computrabajo.com.bo','https://computrabajo.com.bo','{BO}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobs.bg','jobs.bg','https://www.jobs.bg','{BG}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobtiger.bg','jobtiger.bg','https://www.jobtiger.bg','{BG}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('zaplata.bg','zaplata.bg','https://www.zaplata.bg','{BG}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('posao.ba','posao.ba','https://www.posao.ba','{BA}','{EU}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: serda.ba',false),
('boljiposao.com','boljiposao.com','https://boljiposao.com','{BA}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobsbotswana.info','Jobs Botswana','https://jobsbotswana.info','{BW}','{AF}','automatic',true,true,'rss','rss','https://jobsbotswana.info/jobs/feed/','{"title":"dash","link":"/jobs/"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('careerpool.co.bw','careerpool.co.bw','https://careerpool.co.bw','{BW}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('vagas.com.br','vagas.com.br','https://vagas.com.br','{BR}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('catho.com.br','catho.com.br','https://catho.com.br','{BR}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('gupy.io','gupy.io','https://gupy.io','{BR}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('infojobs.com.br','infojobs.com.br','https://infojobs.com.br','{BR}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobcentrebrunei.gov.bn','jobcentrebrunei.gov.bn','https://jobcentrebrunei.gov.bn','{BN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('bruneijobs.com.bn','bruneijobs.com.bn','https://bruneijobs.com.bn','{BN}','{AS}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('emploiburkina.com','emploiburkina.com','https://emploiburkina.com','{BF}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emploi.bi','emploi.bi','https://emploi.bi','{BI}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('reliefweb.int','reliefweb.int','https://reliefweb.int','{BI,SS,DJ,TD,GQ,ER,AF,PS,HT,KM,CG,CD,CU,GM,GN,GW,LR,ML,MR,CF,NE,ST,SO,SD,SY,SL,TL,YE,KP}','{AF,AS,NA}','manual',false,false,null,null,null,'{}','Rəsmi API var, təsdiqlənmiş appname lazımdır (apidoc.reliefweb.int)',false),
('molhr.gov.bt','molhr.gov.bt','https://molhr.gov.bt','{BT}','{AS}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('bhutanjobs.com','bhutanjobs.com','https://www.bhutanjobs.com','{BT}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('careers24.com','careers24.com','https://www.careers24.com','{ZA}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('pnet.co.za','pnet.co.za','https://pnet.co.za','{ZA}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('careerjunction.co.za','careerjunction.co.za','https://careerjunction.co.za','{ZA}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.co.za','indeed.co.za','https://indeed.co.za','{ZA}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobkorea.co.kr','jobkorea.co.kr','https://jobkorea.co.kr','{KR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('saramin.co.kr','saramin.co.kr','https://saramin.co.kr','{KR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('work.go.kr','work.go.kr','https://work.go.kr','{KR}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('wanted.co.kr','wanted.co.kr','https://wanted.co.kr','{KR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('unjobs.org','unjobs.org','https://unjobs.org','{SS,DJ,TD,GQ,ER,SZ,AF,PS,HT,CV,KI,KM,CG,CD,GN,GW,LS,LR,ML,MH,MR,CF,FM,NR,NE,PW,WS,ST,SC,SB,SO,SD,SL,TL,TO,TV,TM,VU,YE}','{AF,AS,NA,OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.dj','emploi.dj','https://www.emploi.dj','{DJ}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('emploi.td','emploi.td','https://emploi.td','{TD}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobs.cz','jobs.cz','https://www.jobs.cz','{CZ}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('prace.cz','prace.cz','https://www.prace.cz','{CZ}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('atmoskop.cz','atmoskop.cz','https://www.atmoskop.cz','{CZ}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('laborum.cl','laborum.cl','https://www.laborum.cl','{CL}','{SA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('trabajando.cl','trabajando.cl','https://www.trabajando.cl','{CL}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('chiletrabajos.cl','ChileTrabajos','https://www.chiletrabajos.cl','{CL}','{SA}','automatic',true,true,'rss','rss','https://www.chiletrabajos.cl/rss.xml','{"title":"pipe_loc"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('51job.com','51job.com','https://51job.com','{CN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('zhaopin.com','zhaopin.com','https://www.zhaopin.com','{CN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('liepin.com','liepin.com','https://www.liepin.com','{CN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('bosszhipin.com','bosszhipin.com','https://www.bosszhipin.com','{CN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobindex.dk','Jobindex','https://www.jobindex.dk','{DK}','{EU}','automatic',true,true,'rss','rss','https://www.jobindex.dk/jobsoegning.rss?q={q}','{"title":"comma"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('workindenmark.dk','workindenmark.dk','https://workindenmark.dk','{DK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ofir.dk','ofir.dk','https://ofir.dk','{DK}','{EU}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 410',false),
('jobnet.dk','jobnet.dk','https://jobnet.dk','{DK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('aldaba.com','aldaba.com','https://www.aldaba.com','{DO}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.do','computrabajo.com.do','https://computrabajo.com.do','{DO}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('ethiojobs.net','ethiojobs.net','https://ethiojobs.net','{ET}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ezega.com','ezega.com','https://www.ezega.com','{ET}','{AF}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 526',false),
('dereja.com','dereja.com','https://dereja.com','{ET}','{AF}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 503',false),
('multitrabajos.com','multitrabajos.com','https://www.multitrabajos.com','{EC}','{SA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('computrabajo.com.ec','computrabajo.com.ec','https://computrabajo.com.ec','{EC}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('porfinempleo.com','porfinempleo.com','https://porfinempleo.com','{EC}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('staff.am','staff.am','https://staff.am','{AM}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job.am','Job.am','https://job.am','{AM}','{AS}','manual',true,false,'rss',null,'https://job.am/api/jobs/feed/','{}','RSS/API var, amma robots.txt avtomatik oxumağa icazə vermir',false),
('careercenter.am','careercenter.am','https://careercenter.am','{AM}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('cv.ee','cv.ee','https://www.cv.ee','{EE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('cvkeskus.ee','CV Keskus','https://www.cvkeskus.ee','{EE}','{EU}','automatic',true,true,'rss','rss','https://www.cvkeskus.ee/rss-listings.xml','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('tootukassa.ee','tootukassa.ee','https://www.tootukassa.ee','{EE}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('eswatinijobs.com','Eswatini Jobs','https://eswatinijobs.com','{SZ}','{AF}','automatic',true,true,'rss','rss','https://eswatinijobs.com/jobs/feed/','{"title":"dash","link":"/jobs/"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('jobs.af','jobs.af','https://jobs.af','{AF}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('acbar.org','acbar.org','https://www.acbar.org','{AF}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploitic.com','emploitic.com','https://emploitic.com','{DZ}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobs.ps','jobs.ps','https://jobs.ps','{PS}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('myjobsfiji.com','MyJobsFiji','https://myjobsfiji.com','{FJ}','{OC}','automatic',true,true,'rss','rss','https://myjobsfiji.com/rss/','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('pacificjobs.org','pacificjobs.org','https://www.pacificjobs.org','{FJ,KI,MH,FM,NR,PW,PG,WS,SB,TO,TV,VU}','{OC}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('jobstreet.com.ph','jobstreet.com.ph','https://jobstreet.com.ph','{PH}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('kalibrr.com','kalibrr.com','https://www.kalibrr.com','{PH,ID}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobfinder.ph','jobfinder.ph','https://jobfinder.ph','{PH}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('philjobnet.gov.ph','philjobnet.gov.ph','https://philjobnet.gov.ph','{PH}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('duunitori.fi','duunitori.fi','https://duunitori.fi','{FI}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('oikotie.fi','oikotie.fi','https://www.oikotie.fi','{FI}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobly.fi','jobly.fi','https://www.jobly.fi','{FI}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('tyomarkkinatori.fi','tyomarkkinatori.fi','https://tyomarkkinatori.fi','{FI}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('francetravail.fr','francetravail.fr','https://www.francetravail.fr','{FR}','{EU}','pending_review',false,false,null,null,null,'{}','Rəsmi API var, qeydiyyat lazımdır (francetravail.io)',false),
('apec.fr','apec.fr','https://www.apec.fr','{FR}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('hellowork.com','hellowork.com','https://www.hellowork.com','{FR}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('welcometothejungle.com','welcometothejungle.com','https://welcometothejungle.com','{FR}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('indeed.fr','indeed.fr','https://www.indeed.fr','{FR}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobs.ge','jobs.ge','https://jobs.ge','{GE}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('hr.ge','hr.ge','https://www.hr.ge','{GE}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('myjobs.ge','myjobs.ge','https://myjobs.ge','{GE}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobpaw.com','jobpaw.com','https://jobpaw.com','{HT}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('naukri.com','naukri.com','https://www.naukri.com','{IN}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('foundit.in','foundit.in','https://www.foundit.in','{IN}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('shine.com','shine.com','https://www.shine.com','{IN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('timesjobs.com','timesjobs.com','https://timesjobs.com','{IN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('freshersworld.com','freshersworld.com','https://www.freshersworld.com','{IN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('tecoloco.com.hn','tecoloco.com.hn','https://tecoloco.com.hn','{HN}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.hn','computrabajo.com.hn','https://computrabajo.com.hn','{HN}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobsdb.com','jobsdb.com','https://www.jobsdb.com','{HK,TH}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('ctgoodjobs.hk','ctgoodjobs.hk','https://www.ctgoodjobs.hk','{HK}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobs.gov.hk','jobs.gov.hk','https://jobs.gov.hk','{HK}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('mojposao.hr','mojposao.hr','https://mojposao.hr','{HR}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('posao.hr','Posao.hr','https://www.posao.hr','{HR}','{EU}','automatic',true,true,'rss','rss','https://www.posao.hr/rss/','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('hzz.hr','hzz.hr','https://hzz.hr','{HR}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobstreet.co.id','jobstreet.co.id','https://jobstreet.co.id','{ID}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('glints.com','glints.com','https://glints.com','{ID}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('karir.com','karir.com','https://karir.com','{ID}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('akhtaboot.com','akhtaboot.com','https://www.akhtaboot.com','{JO}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('forasna.com','forasna.com','https://forasna.com','{JO,EG}','{AS,AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('iraqjobs.com','iraqjobs.com','https://www.iraqjobs.com','{IQ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('jobinja.ir','jobinja.ir','https://jobinja.ir','{IR}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobvision.ir','JobVision','https://jobvision.ir','{IR}','{AS}','automatic',true,true,'rss','rss','https://jobvision.ir/feed/','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('irantalent.com','irantalent.com','https://www.irantalent.com','{IR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('quera.org','quera.org','https://quera.org','{IR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('irishjobs.ie','irishjobs.ie','https://www.irishjobs.ie','{IE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobs.ie','jobs.ie','https://www.jobs.ie','{IE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('publicjobs.ie','publicjobs.ie','https://publicjobs.ie','{IE}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.ie','indeed.ie','https://www.indeed.ie','{IE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('alfred.is','alfred.is','https://alfred.is','{IS}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job.is','job.is','https://job.is','{IS}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('vinnumalastofnun.is','vinnumalastofnun.is','https://www.vinnumalastofnun.is','{IS}','{EU}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: island.is',false),
('tecnoempleo.com','Tecnoempleo','https://www.tecnoempleo.com','{ES}','{EU}','manual',true,false,'rss',null,'https://www.tecnoempleo.com/alertas-empleo-rss.php','{}','RSS/API var, amma robots.txt avtomatik oxumağa icazə vermir',false),
('indeed.es','indeed.es','https://www.indeed.es','{ES}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('sepe.es','sepe.es','https://sepe.es','{ES}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('alljobs.co.il','alljobs.co.il','https://alljobs.co.il','{IL}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('drushim.co.il','drushim.co.il','https://drushim.co.il','{IL}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobmaster.co.il','jobmaster.co.il','https://jobmaster.co.il','{IL}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('arbetsformedlingen.se','Arbetsförmedlingen (JobTech)','https://arbetsformedlingen.se','{SE}','{EU}','automatic',true,true,'api','jobtech','https://jobsearch.api.jobtechdev.se/search?q={q}&limit=60','{}','Rəsmi açıq API, robots.txt icazə verir',false),
('jobbsafari.se','jobbsafari.se','https://jobbsafari.se','{SE}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('indeed.se','indeed.se','https://indeed.se','{SE}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('blocketjobb.se','blocketjobb.se','https://www.blocketjobb.se','{SE}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('jobs.ch','jobs.ch','https://www.jobs.ch','{CH}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobscout24.ch','jobscout24.ch','https://www.jobscout24.ch','{CH}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job-room.ch','job-room.ch','https://www.job-room.ch','{CH}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('indeed.ch','indeed.ch','https://www.indeed.ch','{CH}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('infojobs.it','infojobs.it','https://infojobs.it','{IT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.it','indeed.it','https://www.indeed.it','{IT}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('cliclavoro.gov.it','cliclavoro.gov.it','https://cliclavoro.gov.it','{IT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('subito.it','subito.it','https://www.subito.it','{IT}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('expressodasilhas.cv','expressodasilhas.cv','https://expressodasilhas.cv','{CV}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('bongthom.com','BongThom','https://www.bongthom.com','{KH}','{AS}','automatic',true,true,'rss','rss','https://www.bongthom.com/rss.xml','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('camhr.com','camhr.com','https://camhr.com','{KH}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('pelprek.com','pelprek.com','https://www.pelprek.com','{KH}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('jobincameroon.com','jobincameroon.com','https://jobincameroon.com','{CM}','{AF}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 400',false),
('emploi.cm','emploi.cm','https://emploi.cm','{CM}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobbank.gc.ca','Job Bank (Kanada hökuməti)','https://jobbank.gc.ca','{CA}','{NA}','automatic',true,true,'rss','rss','https://www.jobbank.gc.ca/jobsearch/feed/jobSearchRSSfeed?searchstring={q}','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('indeed.ca','indeed.ca','https://www.indeed.ca','{CA}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('workopolis.com','workopolis.com','https://workopolis.com','{CA}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('eluta.ca','eluta.ca','https://www.eluta.ca','{CA}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('brightermonday.co.ke','brightermonday.co.ke','https://brightermonday.co.ke','{KE}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('fuzu.com','fuzu.com','https://www.fuzu.com','{KE,UG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('myjobmag.co.ke','myjobmag.co.ke','https://myjobmag.co.ke','{KE}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ergodotisi.com','ergodotisi.com','https://ergodotisi.com','{CY}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('cyprusjobs.com','cyprusjobs.com','https://www.cyprusjobs.com','{CY}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('kariera.com.cy','kariera.com.cy','https://kariera.com.cy','{CY}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.co','computrabajo.com.co','https://computrabajo.com.co','{CO}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('elempleo.com','elempleo.com','https://www.elempleo.com','{CO}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('magneto365.com','magneto365.com','https://www.magneto365.com','{CO}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.cg','emploi.cg','https://emploi.cg','{CG}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emploi.cd','emploi.cd','https://emploi.cd','{CD}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('kosovajob.com','kosovajob.com','https://kosovajob.com','{XK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('portalpune.com','portalpune.com','https://portalpune.com','{XK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.co.cr','computrabajo.co.cr','https://computrabajo.co.cr','{CR}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('elempleo.co.cr','elempleo.co.cr','https://elempleo.co.cr','{CR}','{NA}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('emploi.ci','emploi.ci','https://emploi.ci','{CI}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('novojob.com','novojob.com','https://www.novojob.com','{CI,SN}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('trabajadores.cu','trabajadores.cu','https://www.trabajadores.cu','{CU}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.ga','emploi.ga','https://emploi.ga','{GA}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('gambiajobs.com','gambiajobs.com','https://gambiajobs.com','{GM}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobberman.com.gh','jobberman.com.gh','https://jobberman.com.gh','{GH}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobsinghana.com','jobsinghana.com','https://www.jobsinghana.com','{GH}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ghanayello.com','ghanayello.com','https://ghanayello.com','{GH}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('enbek.kz','enbek.kz','https://www.enbek.kz','{KZ}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('headhunter.kz','headhunter.kz','https://www.headhunter.kz','{KZ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: ECONNRESET',false),
('rabota.nur.kz','rabota.nur.kz','https://rabota.nur.kz','{KZ}','{AS}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('qatarliving.com','qatarliving.com','https://www.qatarliving.com','{QA}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('headhunter.kg','headhunter.kg','https://headhunter.kg','{KG}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job.kg','job.kg','https://www.job.kg','{KG}','{AS}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('tecoloco.com.gt','tecoloco.com.gt','https://tecoloco.com.gt','{GT}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.gt','computrabajo.com.gt','https://computrabajo.com.gt','{GT}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emploi-guinee.com','emploi-guinee.com','https://www.emploi-guinee.com','{GN}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('108.jobs','108.jobs','https://108.jobs','{LA}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobinlaos.com','jobinlaos.com','https://jobinlaos.com','{LA}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('cv.lv','cv.lv','https://www.cv.lv','{LV}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('visidarbi.lv','visidarbi.lv','https://www.visidarbi.lv','{LV}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('nva.gov.lv','nva.gov.lv','https://nva.gov.lv','{LV}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('lesothojobs.com','lesothojobs.com','https://www.lesothojobs.com','{LS}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('liberiahrjobs.com','liberiahrjobs.com','https://liberiahrjobs.com','{LR}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobs.li','jobs.li','https://www.jobs.li','{LI}','{EU}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: CERT_HAS_EXPIRED',false),
('liechtenstein.li','liechtenstein.li','https://www.liechtenstein.li','{LI}','{EU}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: UNABLE_TO_VERIFY_LEAF_SIGNATURE',false),
('cvbankas.lt','cvbankas.lt','https://www.cvbankas.lt','{LT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('cv.lt','cv.lt','https://www.cv.lt','{LT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('uzt.lt','uzt.lt','https://uzt.lt','{LT}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('hirelebanese.com','hirelebanese.com','https://www.hirelebanese.com','{LB}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('daleelmadani.org','daleelmadani.org','https://www.daleelmadani.org','{LB}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('libyajobs.ly','libyajobs.ly','https://libyajobs.ly','{LY}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('adem.public.lu','adem.public.lu','https://adem.public.lu','{LU}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('moovijob.com','moovijob.com','https://moovijob.com','{LU}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobs.lu','jobs.lu','https://www.jobs.lu','{LU}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.lu','indeed.lu','https://www.indeed.lu','{LU}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('profession.hu','Profession.hu','https://www.profession.hu','{HU}','{EU}','automatic',true,true,'rss','rss','https://www.profession.hu/allasok?rss','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('cvonline.hu','cvonline.hu','https://www.cvonline.hu','{HU}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobline.hu','jobline.hu','https://www.jobline.hu','{HU}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.mg','emploi.mg','https://www.emploi.mg','{MG}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('jobmada.com','jobmada.com','https://www.jobmada.com','{MG}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobs.gov.mo','jobs.gov.mo','https://jobs.gov.mo','{MO}','{AS}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('macauhr.com','macauhr.com','https://www.macauhr.com','{MO}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('vrabotuvanje.com.mk','vrabotuvanje.com.mk','https://vrabotuvanje.com.mk','{MK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('najdirabota.com','najdirabota.com','https://www.najdirabota.com','{MK}','{EU}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: vrabotuvanje.com.mk',false),
('jobinmalawi.com','jobinmalawi.com','https://www.jobinmalawi.com','{MW}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('malawijobs.com','malawijobs.com','https://www.malawijobs.com','{MW}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobstreet.com.my','jobstreet.com.my','https://jobstreet.com.my','{MY}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('hiredly.com','hiredly.com','https://www.hiredly.com','{MY}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('maukerja.my','maukerja.my','https://www.maukerja.my','{MY}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.com.my','indeed.com.my','https://indeed.com.my','{MY}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobsmaldives.com','jobsmaldives.com','https://www.jobsmaldives.com','{MV}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('jobcenter.mv','jobcenter.mv','https://jobcenter.mv','{MV}','{AS}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 520',false),
('emploimali.com','emploimali.com','https://emploimali.com','{ML}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobsinmalta.com','jobsinmalta.com','https://jobsinmalta.com','{MT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('keepmeposted.com.mt','keepmeposted.com.mt','https://keepmeposted.com.mt','{MT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobsplus.gov.mt','jobsplus.gov.mt','https://jobsplus.gov.mt','{MT}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('myjob.mu','myjob.mu','https://myjob.mu','{MU}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('careerhub.mu','careerhub.mu','https://careerhub.mu','{MU}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.mr','emploi.mr','https://www.emploi.mr','{MR}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('occ.com.mx','occ.com.mx','https://occ.com.mx','{MX}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('computrabajo.com.mx','computrabajo.com.mx','https://computrabajo.com.mx','{MX}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('indeed.com.mx','indeed.com.mx','https://indeed.com.mx','{MX}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('rekrute.com','rekrute.com','https://www.rekrute.com','{MA}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emploi.ma','emploi.ma','https://emploi.ma','{MA}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('marocannonces.com','marocannonces.com','https://www.marocannonces.com','{MA}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('wuzzuf.net','wuzzuf.net','https://wuzzuf.net','{EG}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('rabota.md','rabota.md','https://www.rabota.md','{MD}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('delucru.md','delucru.md','https://www.delucru.md','{MD}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('angajat.md','angajat.md','https://angajat.md','{MD}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('monacojob.mc','monacojob.mc','https://www.monacojob.mc','{MC}','{EU}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('emploi-monaco.com','emploi-monaco.com','https://www.emploi-monaco.com','{MC}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('zangia.mn','zangia.mn','https://www.zangia.mn','{MN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('biznetwork.mn','biznetwork.mn','https://biznetwork.mn','{MN}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('zaposli.me','zaposli.me','https://zaposli.me','{ME}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('prekoveze.me','prekoveze.me','https://prekoveze.me','{ME}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('emprego.co.mz','emprego.co.mz','https://emprego.co.mz','{MZ}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('mmo.co.mz','mmo.co.mz','https://mmo.co.mz','{MZ}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobnet.com.mm','jobnet.com.mm','https://jobnet.com.mm','{MM}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('myanmarjoblink.com','myanmarjoblink.com','https://www.myanmarjoblink.com','{MM}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobs.com.na','jobs.com.na','https://jobs.com.na','{NA}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('namijob.com','namijob.com','https://namijob.com','{NA}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('merojob.com','merojob.com','https://merojob.com','{NP}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobsnepal.com','jobsnepal.com','https://www.jobsnepal.com','{NP}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('kumarijob.com','kumarijob.com','https://www.kumarijob.com','{NP}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('nationalevacaturebank.nl','nationalevacaturebank.nl','https://www.nationalevacaturebank.nl','{NL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('werk.nl','werk.nl','https://www.werk.nl','{NL}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TypeError',false),
('indeed.nl','indeed.nl','https://www.indeed.nl','{NL}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('intermediair.nl','intermediair.nl','https://www.intermediair.nl','{NL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('nigeremploi.com','nigeremploi.com','https://nigeremploi.com','{NE}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobberman.com','jobberman.com','https://www.jobberman.com','{NG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('myjobmag.com','myjobmag.com','https://www.myjobmag.com','{NG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('hotnigerianjobs.com','Hot Nigerian Jobs','https://www.hotnigerianjobs.com','{NG}','{AF}','automatic',true,true,'rss','rss','https://www.hotnigerianjobs.com/feed/rss.xml','{"title":"at_word"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('ngcareers.com','ngcareers.com','https://www.ngcareers.com','{NG}','{AF}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: www.jobberman.com',false),
('tecoloco.com.ni','tecoloco.com.ni','https://tecoloco.com.ni','{NI}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.ni','computrabajo.com.ni','https://computrabajo.com.ni','{NI}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('finn.no/job','finn.no/job','https://finn.no/job','{NO}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('arbeidsplassen.nav.no','Arbeidsplassen (NAV)','https://arbeidsplassen.nav.no','{NO}','{EU}','automatic',true,true,'api','nav','https://pam-stilling-feed.nav.no/api/v1/feed?last=true','{}','Rəsmi açıq API, robots.txt icazə verir',false),
('jobbnorge.no','jobbnorge.no','https://www.jobbnorge.no','{NO}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('hh.uz','hh.uz','https://www.hh.uz','{UZ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('ishkop.uz','ishkop.uz','https://ishkop.uz','{UZ}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('rabota.uz','rabota.uz','https://www.rabota.uz','{UZ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('rozee.pk','rozee.pk','https://rozee.pk','{PK}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('mustakbil.com','mustakbil.com','https://www.mustakbil.com','{PK}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('brightspyre.com','brightspyre.com','https://www.brightspyre.com','{PK}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.com.pk','indeed.com.pk','https://indeed.com.pk','{PK}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('konzerta.com.pa','konzerta.com.pa','https://konzerta.com.pa','{PA}','{NA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('encuentra24.com','encuentra24.com','https://encuentra24.com','{PA}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('pngworkforce.com','pngworkforce.com','https://www.pngworkforce.com','{PG}','{OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.py','computrabajo.com.py','https://computrabajo.com.py','{PY}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('clasipar.paraguay.com','clasipar.paraguay.com','https://clasipar.paraguay.com','{PY}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('bumeran.com.pe','bumeran.com.pe','https://bumeran.com.pe','{PE}','{SA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('computrabajo.com.pe','computrabajo.com.pe','https://computrabajo.com.pe','{PE}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('aptitus.com','aptitus.com','https://www.aptitus.com','{PE}','{SA}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: www.bumeran.com.pe',false),
('pracuj.pl','pracuj.pl','https://www.pracuj.pl','{PL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('olx.pl/praca','olx.pl/praca','https://olx.pl/praca','{PL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('justjoin.it','justjoin.it','https://justjoin.it','{PL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('nofluffjobs.com','No Fluff Jobs','https://nofluffjobs.com','{PL}','{EU}','automatic',true,true,'rss','rss','https://nofluffjobs.com/rss','{"title":"at"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('rocketjobs.pl','rocketjobs.pl','https://rocketjobs.pl','{PL}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('net-empregos.com','Net-Empregos','https://www.net-empregos.com','{PT}','{EU}','automatic',true,true,'rss','rss','https://www.net-empregos.com/rssfeed.asp','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('emprego.sapo.pt','emprego.sapo.pt','https://emprego.sapo.pt','{PT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.pt','indeed.pt','https://www.indeed.pt','{PT}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('iefp.pt','iefp.pt','https://iefp.pt','{PT}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('clasificadosonline.com','clasificadosonline.com','https://clasificadosonline.com','{PR}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobinrwanda.com','jobinrwanda.com','https://www.jobinrwanda.com','{RW}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('greatrwandajobs.com','greatrwandajobs.com','https://www.greatrwandajobs.com','{RW}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ejobs.ro','ejobs.ro','https://www.ejobs.ro','{RO}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('bestjobs.eu','bestjobs.eu','https://bestjobs.eu','{RO}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('hipo.ro','hipo.ro','https://www.hipo.ro','{RO}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('anofm.ro','anofm.ro','https://www.anofm.ro','{RO}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('headhunter.ru','headhunter.ru','https://www.headhunter.ru','{RU}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('superjob.ru','superjob.ru','https://www.superjob.ru','{RU}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('rabota.ru','rabota.ru','https://www.rabota.ru','{RU}','{EU}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('avito.ru/rabota','avito.ru/rabota','https://avito.ru/rabota','{RU}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('tecoloco.com.sv','tecoloco.com.sv','https://tecoloco.com.sv','{SV}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.sv','computrabajo.com.sv','https://computrabajo.com.sv','{SV}','{NA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('lavoro.gov.sm','lavoro.gov.sm','https://lavoro.gov.sm','{SM}','{EU}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('emploi.sn','emploi.sn','https://www.emploi.sn','{SN}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: UNABLE_TO_VERIFY_LEAF_SIGNATURE',false),
('senjob.com','senjob.com','https://senjob.com','{SN}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('poslovi.infostud.com','poslovi.infostud.com','https://poslovi.infostud.com','{RS}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('helloworld.rs','HelloWorld.rs','https://helloworld.rs','{RS}','{EU}','automatic',true,true,'rss','rss','https://www.helloworld.rs/rss/','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('lakodoposla.com','lakodoposla.com','https://www.lakodoposla.com','{RS}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobs.sc','jobs.sc','https://jobs.sc','{SC}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jadarat.sa','jadarat.sa','https://jadarat.sa','{SA}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('mycareersfuture.gov.sg','mycareersfuture.gov.sg','https://mycareersfuture.gov.sg','{SG}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobstreet.com.sg','jobstreet.com.sg','https://jobstreet.com.sg','{SG}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobsdb.com.sg','jobsdb.com.sg','https://jobsdb.com.sg','{SG}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('fastjobs.sg','fastjobs.sg','https://www.fastjobs.sg','{SG}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('profesia.sk','profesia.sk','https://profesia.sk','{SK}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('kariera.sk','kariera.sk','https://www.kariera.sk','{SK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('pracuj.sk','pracuj.sk','https://pracuj.sk','{SK}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('mojedelo.com','mojedelo.com','https://www.mojedelo.com','{SI}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('optius.com','optius.com','https://www.optius.com','{SI}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('ess.gov.si','ess.gov.si','https://ess.gov.si','{SI}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('somalijobs.net','somalijobs.net','https://www.somalijobs.net','{SO}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('sudanjob.net','sudanjob.net','https://sudanjob.net','{SD}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job.sr','job.sr','https://www.job.sr','{SR}','{SA}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('syriajob.com','syriajob.com','https://www.syriajob.com','{SY}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('jobsearchsl.com','jobsearchsl.com','https://www.jobsearchsl.com','{SL}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('timor-leste.gov.tl','timor-leste.gov.tl','https://timor-leste.gov.tl','{TL}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('topjobs.lk','topjobs.lk','https://topjobs.lk','{LK}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('xpressjobs.lk','xpressjobs.lk','https://www.xpressjobs.lk','{LK}','{AS}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: xpress.jobs',false),
('jobs.lk','jobs.lk','https://jobs.lk','{LK}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('somon.tj','somon.tj','https://somon.tj','{TJ}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('job.tj','job.tj','https://www.job.tj','{TJ}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: EAI_AGAIN',false),
('jobthai.com','jobthai.com','https://www.jobthai.com','{TH}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobbkk.com','jobbkk.com','https://www.jobbkk.com','{TH}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('ajira.go.tz','ajira.go.tz','https://ajira.go.tz','{TZ}','{AF}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('brightermonday.co.tz','brightermonday.co.tz','https://brightermonday.co.tz','{TZ}','{AF}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: www.tatcafrica.com',false),
('zoomtanzania.com','zoomtanzania.com','https://www.zoomtanzania.com','{TZ}','{AF}','unavailable',false,false,null,null,null,'{}','Sayt açılmır: ENOTFOUND',false),
('104.com.tw','104.com.tw','https://104.com.tw','{TW}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('1111.com.tw','1111.com.tw','https://1111.com.tw','{TW}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('518.com.tw','518.com.tw','https://518.com.tw','{TW}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('yourator.co','yourator.co','https://www.yourator.co','{TW}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('emploi.tg','emploi.tg','https://emploi.tg','{TG}','{AF}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jobstt.com','jobstt.com','https://jobstt.com','{TT}','{NA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('tanitjobs.com','TanitJobs','https://www.tanitjobs.com','{TN}','{AF}','manual',true,false,'rss',null,'https://www.tanitjobs.com/rss/','{}','RSS var, amma sayt bulud serverindən gələn sorğunu bloklayır (403)',false),
('keejob.com','Keejob','https://www.keejob.com','{TN}','{AF}','automatic',true,true,'rss','rss','https://www.keejob.com/rss/jobs','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('emploi.nat.tn','emploi.nat.tn','https://emploi.nat.tn','{TN}','{AF}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: ECONNRESET',false),
('kariyer.net','kariyer.net','https://www.kariyer.net','{TR}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('yenibiris.com','yenibiris.com','https://yenibiris.com','{TR}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('eleman.net','eleman.net','https://www.eleman.net','{TR}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('iskur.gov.tr','iskur.gov.tr','https://iskur.gov.tr','{TR}','{AS}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: ECONNRESET',false),
('secretcv.com','secretcv.com','https://www.secretcv.com','{TR}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('turkmenportal.com','turkmenportal.com','https://turkmenportal.com','{TM}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('work.ua','work.ua','https://work.ua','{UA}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('robota.ua','robota.ua','https://robota.ua','{UA}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('jooble.org','jooble.org','https://jooble.org','{UA}','{EU}','manual',false,false,null,null,null,'{}','API var, açar lazımdır (jooble.org/api/about)',false),
('djinni.co','Djinni','https://djinni.co','{UA}','{EU}','automatic',true,true,'rss','rss','https://djinni.co/jobs/rss/?primary_keyword=JavaScript','{}','Saytın öz RSS-i, robots.txt icazə verir',false),
('brightermonday.co.ug','brightermonday.co.ug','https://brightermonday.co.ug','{UG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('greatugandajobs.com','greatugandajobs.com','https://www.greatugandajobs.com','{UG}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('buscojobs.com.uy','buscojobs.com.uy','https://buscojobs.com.uy','{UY}','{SA}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('computrabajo.com.uy','computrabajo.com.uy','https://computrabajo.com.uy','{UY}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('gallito.com.uy','gallito.com.uy','https://gallito.com.uy','{UY}','{SA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('vatican.va','vatican.va','https://www.vatican.va','{VA}','{EU}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('bumeran.com.ve','bumeran.com.ve','https://bumeran.com.ve','{VE}','{SA}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('computrabajo.com.ve','computrabajo.com.ve','https://computrabajo.com.ve','{VE}','{SA}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('vietnamworks.com','vietnamworks.com','https://www.vietnamworks.com','{VN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('topcv.vn','topcv.vn','https://topcv.vn','{VN}','{AS}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('careerbuilder.vn','careerbuilder.vn','https://www.careerbuilder.vn','{VN}','{AS}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: careerviet.vn',false),
('vieclam24h.vn','vieclam24h.vn','https://vieclam24h.vn','{VN}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jamaicajobsonline.com','jamaicajobsonline.com','https://www.jamaicajobsonline.com','{JM}','{NA}','pending_review',false,false,null,null,null,'{}','Yoxlamada cavab vermədi: TimeoutError',false),
('rikunabi.com','rikunabi.com','https://www.rikunabi.com','{JP}','{AS}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 503',false),
('mynavi.jp','mynavi.jp','https://mynavi.jp','{JP}','{AS}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 503',false),
('daijob.com','daijob.com','https://www.daijob.com','{JP}','{AS}','pending_review',false,false,null,null,null,'{}','Açılır, amma vakansiya yayımladığı təsdiqlənmədi',false),
('gaijinpot.com','gaijinpot.com','https://gaijinpot.com','{JP}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('seek.co.nz','seek.co.nz','https://seek.co.nz','{NZ}','{OC}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('trademe.co.nz/jobs','trademe.co.nz/jobs','https://trademe.co.nz/jobs','{NZ}','{OC}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('careers.govt.nz','careers.govt.nz','https://careers.govt.nz','{NZ}','{OC}','pending_review',false,false,null,null,null,'{}','Başqa sayta yönləndirir: tahatu.govt.nz',false),
('indeed.co.nz','indeed.co.nz','https://indeed.co.nz','{NZ}','{OC}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('yemenhr.com','yemenhr.com','https://yemenhr.com','{YE}','{AS}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('kariera.gr','kariera.gr','https://kariera.gr','{GR}','{EU}','manual',false,false,null,null,null,'{}','Sayt botları bloklayır, yalnız əl ilə müraciət',false),
('skywalker.gr','skywalker.gr','https://www.skywalker.gr','{GR}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('jobfind.gr','jobfind.gr','https://www.jobfind.gr','{GR}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('indeed.gr','indeed.gr','https://www.indeed.gr','{GR}','{EU}','pending_review',false,false,null,null,null,'{}','Sayt xəta verir: HTTP 503',false),
('gozambiajobs.com','Go Zambia Jobs','https://gozambiajobs.com','{ZM}','{AF}','manual',true,false,'rss',null,'https://gozambiajobs.com/rss/jobs','{"title":"at_word"}','RSS/API var, amma robots.txt avtomatik oxumağa icazə vermir',false),
('jobwebzambia.com','JobWeb Zambia','https://jobwebzambia.com','{ZM}','{AF}','automatic',true,true,'rss','rss','https://jobwebzambia.com/feed/','{"title":"at_word","link":"/jobs/"}','Saytın öz RSS-i, robots.txt icazə verir',false),
('vacancymail.co.zw','vacancymail.co.zw','https://vacancymail.co.zw','{ZW}','{AF}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',false),
('swissdevjobs.ch','SwissDevJobs','https://www.swissdevjobs.ch','{CH}','{EU}','automatic',true,true,'rss','rss','https://swissdevjobs.ch/rss','{"title":"at_salary"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('germantechjobs.de','GermanTechJobs','https://www.germantechjobs.de','{DE}','{EU}','automatic',true,true,'rss','rss','https://germantechjobs.de/rss','{"title":"at_salary"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('devitjobs.uk','DevITjobs UK','https://www.devitjobs.uk','{GB}','{EU}','automatic',true,true,'rss','rss','https://devitjobs.uk/rss','{"title":"at_salary"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('devitjobs.nl','DevITjobs NL','https://www.devitjobs.nl','{NL}','{EU}','automatic',true,true,'rss','rss','https://devitjobs.nl/rss','{"title":"at_salary"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('devitjobs.com','DevITjobs US','https://www.devitjobs.com','{US}','{NA}','automatic',true,true,'rss','rss','https://devitjobs.com/rss','{"title":"at_salary"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('itjobs.pt','ITJobs.pt','https://www.itjobs.pt','{PT}','{EU}','manual',true,false,'rss',null,'https://www.itjobs.pt/feed/emprego','{}','RSS var, amma sayt bulud serverindən gələn sorğunu bloklayır (403)',true),
('landing.jobs','Landing.jobs','https://www.landing.jobs','{}','{}','manual',true,false,'api',null,'https://landing.jobs/api/v1/jobs?limit=100','{}','RSS/API var, amma robots.txt avtomatik oxumağa icazə vermir',true),
('weworkremotely.com','We Work Remotely','https://www.weworkremotely.com','{}','{}','automatic',true,true,'rss','rss','https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss','{"title":"colon","remote":true}','Saytın öz RSS-i, robots.txt icazə verir',true),
('remotive.com','Remotive','https://www.remotive.com','{}','{}','automatic',true,true,'api','remotive','https://remotive.com/api/remote-jobs?category=software-dev','{}','Rəsmi açıq API: sayt istifadəyə yazılı icazə verir, gündə ən çox 4 sorğu',true),
('workingnomads.com','Working Nomads','https://www.workingnomads.com','{}','{}','automatic',true,true,'api','workingnomads','https://www.workingnomads.com/api/exposed_jobs/','{}','Rəsmi açıq API, robots.txt icazə verir',true),
('4dayweek.io','4 Day Week','https://www.4dayweek.io','{}','{}','automatic',true,true,'api','fourday','https://4dayweek.io/api','{}','Rəsmi açıq API, robots.txt icazə verir',true),
('himalayas.app','Himalayas','https://www.himalayas.app','{}','{}','automatic',true,false,'api',null,null,'{}','JobLevel-in birbaşa axtarışındadır (auto-run)',true),
('remoteok.com','Remote OK','https://www.remoteok.com','{}','{}','automatic',true,false,'api',null,null,'{}','JobLevel-in birbaşa axtarışındadır (auto-run)',true),
('jobicy.com','Jobicy','https://www.jobicy.com','{}','{}','automatic',true,false,'api',null,null,'{}','JobLevel-in birbaşa axtarışındadır (auto-run)',true),
('news.ycombinator.com','Hacker News (Who is hiring)','https://news.ycombinator.com','{}','{}','automatic',true,false,'api',null,null,'{}','JobLevel-in birbaşa axtarışındadır (auto-run)',true),
('arbeitnow.com','Arbeitnow','https://www.arbeitnow.com','{}','{}','automatic',true,false,'api',null,null,'{}','JobLevel-in birbaşa axtarışındadır (auto-run)',true),
('adzuna.com','Adzuna','https://www.adzuna.com','{}','{}','manual',true,false,null,null,null,'{}','Rəsmi API var, pulsuz açar lazımdır (developer.adzuna.com)',true),
('jobs.ac.uk','jobs.ac.uk','https://jobs.ac.uk','{GB}','{EU}','manual',true,false,null,null,null,'{}','Sayt işləyir. Rəsmi açıq API/RSS tapılmadı',true),
-- v8: remote saytlar və remote işə götürən şirkətlər
('remotefirstjobs.com','Remote First Jobs','https://remotefirstjobs.com','{}','{}','automatic',true,true,'rss','rss','https://remotefirstjobs.com/rss/jobs.rss','{"title":"at_word","remote":true}','Saytın öz RSS-i, robots.txt icazə verir',true),
('realworkfromanywhere.com','Real Work From Anywhere','https://www.realworkfromanywhere.com','{}','{}','automatic',true,true,'rss','rss','https://www.realworkfromanywhere.com/rss.xml','{"title":"at_word","remote":true}','Saytın öz RSS-i, robots.txt icazə verir',true),
('nodesk.co','NoDesk','https://nodesk.co','{}','{}','automatic',true,true,'rss','rss','https://nodesk.co/remote-jobs/index.xml','{"title":"at_word","remote":true}','Saytın öz RSS-i, robots.txt icazə verir',true),
('golangprojects.com','Golangprojects','https://www.golangprojects.com','{}','{}','automatic',true,true,'rss','rss','https://www.golangprojects.com/rss.xml','{"title":"at","remote":true,"link":"remotework"}','Saytın öz RSS-i, robots.txt icazə verir',true),
('python.org/jobs','Python.org Jobs','https://www.python.org/jobs/','{}','{}','automatic',true,true,'rss','rss','https://www.python.org/jobs/feed/rss/','{"title":"comma"}','Saytın öz RSS-i',true),
('jobs.wordpress.net','WordPress Jobs','https://jobs.wordpress.net','{}','{}','automatic',true,true,'rss','rss','https://jobs.wordpress.net/feed/','{}','Saytın öz RSS-i',true),
('greenhouse.io/gitlab','GitLab','https://job-boards.greenhouse.io/gitlab','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/gitlab/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/grafanalabs','Grafana Labs','https://job-boards.greenhouse.io/grafanalabs','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/grafanalabs/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/canonical','Canonical','https://job-boards.greenhouse.io/canonical','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/canonical/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/mozilla','Mozilla','https://job-boards.greenhouse.io/mozilla','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/mozilla/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/automatticcareers','Automattic','https://job-boards.greenhouse.io/automatticcareers','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/automatticcareers/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/wikimedia','Wikimedia Foundation','https://job-boards.greenhouse.io/wikimedia','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/wikimedia/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('greenhouse.io/cloudflare','Cloudflare','https://job-boards.greenhouse.io/cloudflare','{}','{}','automatic',true,true,'api','greenhouse','https://boards-api.greenhouse.io/v1/boards/cloudflare/jobs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/posthog','PostHog','https://jobs.ashbyhq.com/posthog','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/posthog','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/supabase','Supabase','https://jobs.ashbyhq.com/supabase','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/supabase','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/zapier','Zapier','https://jobs.ashbyhq.com/zapier','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/zapier','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/n8n','n8n','https://jobs.ashbyhq.com/n8n','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/n8n','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/linear','Linear','https://jobs.ashbyhq.com/linear','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/linear','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('ashbyhq.com/elevenlabs','ElevenLabs','https://jobs.ashbyhq.com/elevenlabs','{}','{}','automatic',true,true,'api','ashby','https://api.ashbyhq.com/posting-api/job-board/elevenlabs','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('lever.co/jobgether','Jobgether','https://jobs.lever.co/jobgether','{}','{}','automatic',true,true,'api','lever','https://api.lever.co/v0/postings/jobgether?mode=json','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true),
('lever.co/spotify','Spotify','https://jobs.lever.co/spotify','{}','{}','automatic',true,true,'api','lever','https://api.lever.co/v0/postings/spotify?mode=json','{}','Şirkətin rəsmi açıq vakansiya API-si. Formanı SAYTLAR.cmd doldurur',true)
on conflict (domain) do nothing;

-- Admin: BULUD qurulumunda işlədilən hesab. Yalnız bir istifadəçi varsa, o admin olur.
insert into public.app_admins (user_id)
select id from auth.users where (select count(*) from auth.users) = 1 on conflict do nothing;

-- Hər 5 dəqiqədə bir mənbə (cloud-cron.sql-dəki eyni Vault sirləri ilə)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('joblevel-sync-sources', 'joblevel-expire-jobs');
    perform cron.schedule('joblevel-sync-sources', '3-59/5 * * * *', $c$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'joblevel_project_url') || '/functions/v1/sync-sources',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'joblevel_cron_secret')),
        body := '{}'::jsonb, timeout_milliseconds := 60000) $c$);
    perform cron.schedule('joblevel-expire-jobs', '17 3 * * *', $c$ select public.expire_source_jobs() $c$);
  end if;
end $$;
