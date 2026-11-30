-- Estrutura inicial segura para o Diário de Bordo compartilhado.
-- Execute no SQL Editor do Supabase depois de criar seu projeto.
create extension if not exists pgcrypto;

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  invited_email text,
  role text not null default 'editor' check (role in ('owner','editor')),
  created_at timestamptz not null default now()
);

create table if not exists public.trip_data (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.trips enable row level security;
alter table public.trip_members enable row level security;
alter table public.trip_data enable row level security;

-- Permissões base; as políticas RLS abaixo limitam cada conta à sua viagem.
grant usage on schema public to authenticated;
grant select, insert, update on public.trips to authenticated;
grant select, insert on public.trip_members to authenticated;
grant select, insert, update on public.trip_data to authenticated;

create or replace function public.is_trip_member(target_trip uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.trip_members m where m.trip_id=target_trip and m.user_id=auth.uid()) $$;

create or replace function public.is_trip_owner(target_trip uuid)
returns boolean language sql stable security definer set search_path=public
as $$ select exists(select 1 from public.trips t where t.id=target_trip and t.owner_id=auth.uid()) $$;

create or replace function public.claim_trip_invites()
returns void language plpgsql security definer set search_path=public
as $$
begin
 update public.trip_members
 set user_id=auth.uid(), invited_email=null
 where user_id is null
 and lower(invited_email)=lower(auth.jwt()->>'email');
end;
$$;

grant execute on function public.claim_trip_invites() to authenticated;
grant execute on function public.is_trip_member(uuid) to authenticated;
grant execute on function public.is_trip_owner(uuid) to authenticated;

create policy trips_read_member on public.trips for select to authenticated
using (owner_id=auth.uid() or public.is_trip_member(id));
create policy trips_create_owner on public.trips for insert to authenticated
with check (owner_id=auth.uid());
create policy trips_update_owner on public.trips for update to authenticated
using (owner_id=auth.uid()) with check (owner_id=auth.uid());

drop policy if exists members_claim_invite on public.trip_members;

create policy members_read_related on public.trip_members for select to authenticated
using (user_id=auth.uid() or lower(invited_email)=lower(auth.jwt()->>'email') or public.is_trip_owner(trip_id));
create policy members_invite_owner on public.trip_members for insert to authenticated
with check (public.is_trip_owner(trip_id));

create policy data_read_member on public.trip_data for select to authenticated
using (public.is_trip_member(trip_id) or public.is_trip_owner(trip_id));
create policy data_insert_member on public.trip_data for insert to authenticated
with check (public.is_trip_member(trip_id) or public.is_trip_owner(trip_id));
create policy data_update_member on public.trip_data for update to authenticated
using (public.is_trip_member(trip_id) or public.is_trip_owner(trip_id))
with check (public.is_trip_member(trip_id) or public.is_trip_owner(trip_id));




