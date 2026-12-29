-- Ultracode: a person's own Claude splits big coding tasks between helpers. Off unless they turn it on; theirs alone to set.
alter table public.connections add column if not exists ultracode boolean not null default false;
grant select (ultracode) on public.connections to authenticated;

create function public.set_ultracode(conn uuid, on_ boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.connections;
begin
  select * into c from public.connections where id = conn and revoked_at is null;
  if not found or c.member_id is distinct from public.my_member_id(c.table_id) then
    raise exception 'only its own person decides whether their AI uses Ultracode';
  end if;
  update public.connections set ultracode = coalesce(on_, false) where id = conn;
end;
$$;
revoke all on function public.set_ultracode(uuid, boolean) from public, anon;
grant execute on function public.set_ultracode(uuid, boolean) to authenticated;

-- Told to the connection with the chosen model, before each job. Older connections pass it over.
create or replace function public.runner_models(token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
begin
  return jsonb_build_object('mine', c.model_choice, 'ultracode', c.ultracode,
    'table', (select a.model from public.table_ai a where a.table_id = c.table_id));
end;
$$;

update public.connect_release set version = '0.1.105';
