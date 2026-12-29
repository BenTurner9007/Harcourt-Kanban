-- Lunchbox database setup.
-- Each table is private per person: you only ever see rows with your own user id.
-- (The old house board's tables are left exactly as they were.)

create table if not exists public.recipes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  portions    int  not null default 4,
  keeps_days  int  not null default 3,
  freezes     boolean not null default false,
  cool_bag    boolean not null default false,
  ingredients jsonb not null default '[]'::jsonb,
  method      jsonb not null default '[]'::jsonb,
  notes       text not null default '',
  source_url  text not null default '',
  minutes     int,
  created_at  timestamptz not null default now()
);

create table if not exists public.lunches (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  day        date not null,
  recipe_id  uuid references public.recipes on delete set null,
  label      text not null default '',
  eaten      boolean not null default false,
  unique (user_id, day)
);

create table if not exists public.cravings (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null default auth.uid() references auth.users on delete cascade,
  at       timestamptz not null default now(),
  feeling  text not null default 'other',
  outcome  text not null default 'passed',
  snack    text not null default '',
  note     text not null default ''
);

create table if not exists public.snack_options (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null,
  created_at timestamptz not null default now()
);

create index if not exists lunches_recipe_idx on public.lunches (recipe_id);
create index if not exists recipes_user_idx on public.recipes (user_id);
create index if not exists cravings_user_idx on public.cravings (user_id);
create index if not exists snack_options_user_idx on public.snack_options (user_id);

do $$
declare t text;
begin
  foreach t in array array['recipes', 'lunches', 'cravings', 'snack_options'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated
                    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Added later: link to where a recipe came from.
alter table public.recipes add column if not exists source_url text not null default '';
alter table public.recipes add column if not exists minutes int;
