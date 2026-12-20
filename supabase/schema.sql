-- Graviterra Supabase Schema & Row Level Security
-- Safe to re-run on existing databases (preserves all existing profiles & levels).
-- Paste this entire script into Supabase -> SQL Editor -> New Query -> Run

-- 1. Public Player Profiles (PII like email stays private in auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null default 'Explorer' check (char_length(username) between 2 and 24),
  avatar_color text not null default '#38bdf8' check (avatar_color ~ '^#[0-9a-fA-F]{6}$'),
  levels_created integer not null default 0 check (levels_created >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- 2. Managed Friend Accounts (Sub-accounts created by an email account so friends can log in with a username)
create table if not exists public.managed_accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  manager_id uuid not null references auth.users(id) on delete cascade,
  login_username text not null unique check (login_username ~ '^[a-z0-9][a-z0-9_-]{2,23}$'),
  display_name text not null default 'Explorer' check (char_length(display_name) between 2 and 24),
  avatar_color text not null default '#38bdf8' check (avatar_color ~ '^#[0-9a-fA-F]{6}$'),
  is_disabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_managed_accounts_manager on public.managed_accounts (manager_id, created_at desc);

alter table public.managed_accounts enable row level security;

-- Helper: true when the signed-in user is the manager of target_uid
create or replace function public.is_manager_of(target_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.managed_accounts m
    where m.id = target_uid
      and m.manager_id = auth.uid()
  );
$$;

-- Helper: true when the signed-in user is a managed friend account created by owner_uid
create or replace function public.is_managed_by(owner_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.managed_accounts m
    where m.id = auth.uid()
      and m.manager_id = owner_uid
  );
$$;

-- Helper: true when an auth email belongs to a managed friend account
create or replace function public.is_managed_email(email text)
returns boolean
language sql
immutable
as $$
  select lower(coalesce(email, '')) like '%@%.supabase.co'
      or lower(coalesce(email, '')) like '%@supabase.co'
      or lower(coalesce(email, '')) like '%@friend.graviterra.app';
$$;

-- Helper: true for regular email accounts, or active (non-disabled) managed friend accounts
create or replace function public.is_active_account()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_managed_email(auth.jwt() ->> 'email') then
      exists (
        select 1
        from public.managed_accounts m
        where m.id = auth.uid()
          and m.is_disabled = false
      )
    else true
  end;
$$;

-- Profiles RLS Policies
drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles"
  on public.profiles for select
  to authenticated
  using (public.is_active_account() or auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using ((auth.uid() = id and public.is_active_account()) or public.is_manager_of(id))
  with check ((auth.uid() = id and public.is_active_account()) or public.is_manager_of(id));

-- Managed Accounts RLS Policies & Integrity Triggers
drop policy if exists "Read managed accounts" on public.managed_accounts;
create policy "Read managed accounts"
  on public.managed_accounts for select
  to authenticated
  using (manager_id = auth.uid() or id = auth.uid());

drop policy if exists "Managers can create managed accounts" on public.managed_accounts;
create policy "Managers can create managed accounts"
  on public.managed_accounts for insert
  to authenticated
  with check (
    manager_id = auth.uid()
    and not public.is_managed_email(auth.jwt() ->> 'email')
  );

drop policy if exists "Managers can update managed accounts" on public.managed_accounts;
create policy "Managers can update managed accounts"
  on public.managed_accounts for update
  to authenticated
  using (manager_id = auth.uid())
  with check (manager_id = auth.uid());

drop policy if exists "Managers can delete managed accounts" on public.managed_accounts;
create policy "Managers can delete managed accounts"
  on public.managed_accounts for delete
  to authenticated
  using (manager_id = auth.uid());

create or replace function public.enforce_managed_account_insert()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_target_email text;
  v_target_manager text;
begin
  if public.is_managed_email(auth.jwt() ->> 'email') then
    raise exception 'Managed friend accounts cannot create other accounts.';
  end if;

  if new.manager_id <> auth.uid() then
    raise exception 'Manager ID must match signed-in account.';
  end if;

  if new.id = auth.uid() then
    raise exception 'Cannot register your own account as a managed account.';
  end if;

  new.login_username := lower(trim(new.login_username));

  select u.email, u.raw_user_meta_data ->> 'manager_id'
    into v_target_email, v_target_manager
  from auth.users u
  where u.id = new.id;

  if not found then
    raise exception 'Target account does not exist.';
  end if;

  if not public.is_managed_email(v_target_email)
     or split_part(lower(coalesce(v_target_email, '')), '@', 1) <> new.login_username
  then
    raise exception 'Target account does not match managed login username.';
  end if;

  if v_target_manager is distinct from auth.uid()::text then
    raise exception 'Target account was not created by this manager.';
  end if;

  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_managed_account_insert on public.managed_accounts;
create trigger trg_enforce_managed_account_insert
  before insert on public.managed_accounts
  for each row
  execute function public.enforce_managed_account_insert();

create or replace function public.enforce_managed_account_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.id <> old.id
    or new.manager_id <> old.manager_id
    or new.login_username <> old.login_username
    or new.created_at <> old.created_at
  then
    raise exception 'Immutable managed account fields cannot be changed.';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_managed_account_update on public.managed_accounts;
create trigger trg_enforce_managed_account_update
  before update on public.managed_accounts
  for each row
  execute function public.enforce_managed_account_update();

-- 3. Levels Table
create table if not exists public.levels (
  id text primary key check (char_length(id) between 4 and 80),
  title text not null check (char_length(title) between 1 and 60),
  theme text not null default 'meadow' check (theme in ('meadow', 'sunset', 'twilight', 'alpine')),
  width integer not null default 64 check (width between 24 and 256),
  height integer not null default 32 check (height between 16 and 256),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text not null default 'Creator' check (char_length(owner_name) between 1 and 24),
  is_public boolean not null default true,
  allow_collab boolean not null default true,
  require_all_coins boolean not null default false,
  allow_double_jump boolean not null default false,
  time_limit_sec integer null check (time_limit_sec is null or (time_limit_sec between 5 and 3600)),
  tiles jsonb not null default '{}'::jsonb,
  bg_tiles jsonb not null default '{}'::jsonb,
  play_count integer not null default 0 check (play_count >= 0),
  best_time_ms integer null check (best_time_ms is null or (best_time_ms between 100 and 36000000)),
  best_time_player_id uuid null references auth.users(id) on delete set null,
  best_time_player_name text null check (best_time_player_name is null or char_length(best_time_player_name) <= 24),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_levels_public_updated on public.levels (is_public, updated_at desc);
create index if not exists idx_levels_owner_updated on public.levels (owner_id, updated_at desc);

alter table public.levels enable row level security;

drop policy if exists "Read public or owned levels" on public.levels;
create policy "Read public or owned levels"
  on public.levels for select
  to authenticated
  using (
    public.is_active_account()
    and (is_public = true or owner_id = auth.uid() or public.is_manager_of(owner_id))
  );

drop policy if exists "Owners can create levels" on public.levels;
create policy "Owners can create levels"
  on public.levels for insert
  to authenticated
  with check (public.is_active_account() and owner_id = auth.uid());

drop policy if exists "Owners or collaborators can update levels" on public.levels;
create policy "Owners or collaborators can update levels"
  on public.levels for update
  to authenticated
  using (
    public.is_active_account()
    and (
      owner_id = auth.uid()
      or public.is_manager_of(owner_id)
      or (is_public = true and allow_collab = true and not public.is_managed_by(owner_id))
    )
  )
  with check (
    public.is_active_account()
    and (
      owner_id = auth.uid()
      or public.is_manager_of(owner_id)
      or (is_public = true and allow_collab = true and not public.is_managed_by(owner_id))
    )
  );

drop policy if exists "Owners can delete levels" on public.levels;
create policy "Owners can delete levels"
  on public.levels for delete
  to authenticated
  using (
    public.is_active_account()
    and (owner_id = auth.uid() or public.is_manager_of(owner_id))
  );

-- 4. Protect Owner-Only Columns from Collaborator Edits & Block Managed Accounts on Manager Levels
create or replace function public.enforce_level_update_permissions()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Allow security-definer RPCs (where auth.uid() may update best_time via submit_fastest_clear)
  if current_setting('graviterra.bypass_trigger', true) = '1' then
    return new;
  end if;

  if public.is_managed_by(old.owner_id) then
    raise exception 'Managed friend accounts cannot modify their manager''s levels.';
  end if;

  if old.owner_id <> auth.uid() and not public.is_manager_of(old.owner_id) then
    -- Collaborators may only edit tiles / bg_tiles (and reset best_time when tiles change)
    if new.id <> old.id
      or new.owner_id <> old.owner_id
      or new.owner_name <> old.owner_name
      or new.title <> old.title
      or new.theme <> old.theme
      or new.width <> old.width
      or new.height <> old.height
      or new.is_public <> old.is_public
      or new.allow_collab <> old.allow_collab
      or new.require_all_coins <> old.require_all_coins
      or new.allow_double_jump <> old.allow_double_jump
      or new.time_limit_sec is distinct from old.time_limit_sec
      or new.created_at <> old.created_at
    then
      raise exception 'Only the level owner can modify level settings or ownership.';
    end if;
  else
    -- Even owners and managers cannot reassign ownership or mutate id/created_at
    if new.id <> old.id or new.owner_id <> old.owner_id or new.created_at <> old.created_at then
      raise exception 'Immutable level fields cannot be changed.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_level_update_permissions on public.levels;
create trigger trg_enforce_level_update_permissions
  before update on public.levels
  for each row
  execute function public.enforce_level_update_permissions();

-- 5. Atomic Fastest Clear Record Submission RPC
create or replace function public.submit_fastest_clear(
  p_level_id text,
  p_clear_time_ms integer
)
returns table (
  is_new_record boolean,
  best_time_ms integer,
  best_time_player_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_username text;
  v_clamped integer;
  v_existing_best integer;
  v_existing_name text;
  v_owner_id uuid;
  v_is_public boolean;
begin
  if v_uid is null or not public.is_active_account() then
    raise exception 'Authentication required.';
  end if;

  v_clamped := greatest(100, least(36000000, p_clear_time_ms));

  select l.best_time_ms, l.best_time_player_name, l.owner_id, l.is_public
    into v_existing_best, v_existing_name, v_owner_id, v_is_public
  from public.levels l
  where l.id = p_level_id
  for update;

  if not found then
    return;
  end if;

  if not v_is_public and v_owner_id <> v_uid and not public.is_manager_of(v_owner_id) then
    raise exception 'Permission denied.';
  end if;

  select p.username into v_username from public.profiles p where p.id = v_uid;
  if v_username is null or char_length(trim(v_username)) = 0 then
    v_username := 'Explorer';
  end if;

  if v_existing_best is null or v_clamped < v_existing_best then
    perform set_config('graviterra.bypass_trigger', '1', true);
    update public.levels
       set best_time_ms = v_clamped,
           best_time_player_id = v_uid,
           best_time_player_name = left(v_username, 24),
           updated_at = now()
     where id = p_level_id;
    return query select true, v_clamped, left(v_username, 24);
  else
    return query select false, v_existing_best, coalesce(v_existing_name, 'Explorer');
  end if;
end;
$$;

grant execute on function public.submit_fastest_clear(text, integer) to authenticated;
grant execute on function public.is_manager_of(uuid) to authenticated;
grant execute on function public.is_managed_by(uuid) to authenticated;
grant execute on function public.is_managed_email(text) to authenticated;
grant execute on function public.is_active_account() to authenticated;

-- 6. Grant Table Privileges to Authenticated Users (Row Level Security still enforces every row check)
grant usage on schema public to authenticated;
grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.managed_accounts to authenticated;
grant select, insert, update, delete on table public.levels to authenticated;

-- 7. Enable Realtime updates for levels table
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'levels'
  ) then
    alter publication supabase_realtime add table public.levels;
  end if;
end $$;

-- 8. Confirm any pending managed friend accounts created while "Confirm email" was still enabled
update auth.users
   set email_confirmed_at = now()
 where public.is_managed_email(email)
   and email_confirmed_at is null;

