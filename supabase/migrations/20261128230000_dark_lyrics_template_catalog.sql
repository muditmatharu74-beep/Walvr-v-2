-- Older environments provisioned the catalog separately. Give new environments
-- the built-in Dark Lyrics template without modifying any existing catalog rows.
do $$
begin
  if to_regclass('public.templates') is null then
    create table public.templates (
      id uuid primary key default gen_random_uuid(),
      name text not null,
      description text,
      preview_url text,
      plan_required text default 'free',
      background_type text,
      color_scheme jsonb,
      cut_interval integer default 4,
      caption_position text default 'center',
      caption_style text default 'bold-overlay',
      clip_mood text,
      clip_energy text,
      active boolean default true,
      sort_order integer default 0,
      created_at timestamptz default now()
    );
    alter table public.templates enable row level security;
    revoke all on public.templates from public, anon, authenticated;
    grant select on public.templates to authenticated;
    grant all on public.templates to service_role;
    create policy "Signed-in users can read active templates"
      on public.templates for select to authenticated using (active is true);
  end if;
end $$;

insert into public.templates (
  name, description, plan_required, background_type, color_scheme, cut_interval,
  caption_position, caption_style, clip_mood, clip_energy, active, sort_order
)
select
  'Dark Lyrics', 'Pure black background. Big white text. Nothing else. Timeless.',
  'free', 'dark-solid', '{"text":"#ffffff","colors":["#000000"]}', 5,
  'center', 'bold-overlay', 'dark', 'low', true, 2
where not exists (
  select 1 from public.templates where background_type = 'dark-solid'
);
