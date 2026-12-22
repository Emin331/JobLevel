-- JobLevel: verilenler bazasi sxemi.
-- Supabase -> SQL Editor -> New query -> bu faylin hamisini yapisdirin -> Run.
-- Tekrar islatmek tehlukesizdir.

-- Her musterinin profili ve abunelik veziyyeti
create table if not exists public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  email               text,
  subscription_status text not null default 'none',  -- none | trialing | active | canceled
  plan                text,                           -- standard | pro | premium
  trial_ends_at       timestamptz,
  created_at          timestamptz not null default now()
);

-- Tehlukesizlik: her musteri yalniz OZ profilini gore biler
alter table public.profiles enable row level security;

drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
  on public.profiles for select
  using (auth.uid() = id);

-- Daxil olmus musterilere cedveli oxumaq icazesi (yeni Supabase layihelerinde bu avtomatik verilmir).
-- Hansi setirleri gorecekleri yuxaridaki RLS qaydasi ile mehdudlasir: yalniz ozununku.
grant select on public.profiles to authenticated;

-- Qeyd: musterinin profili deyismesine icaze verilmir. Abunelik saheleri yalniz
-- odenis sistemi (server terefi, service_role) terefinden yenilenecek.

-- Yeni musteri qeydiyyatdan kecende profil avtomatik yaradilir
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
