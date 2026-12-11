-- Older preview databases omitted the balance columns used by billing and Create.
-- Existing databases already have the columns and keep their signup policy.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'credits'
  ) then
    alter table public.profiles add column credits integer default 300;
  end if;
end $$;

alter table public.profiles add column if not exists credits_reset_date timestamptz;
