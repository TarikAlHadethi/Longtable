-- Handing the table over keeps the one handing it over as a co-owner, and the table may be handed to a co-owner too,
-- so the new main owner can hand it straight back.
CREATE OR REPLACE FUNCTION public.transfer_ownership(m uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  who public.members;
  me uuid;
begin
  select * into who from public.members where id = m;
  if not found then
    raise exception 'only the owner can hand the table over';
  end if;
  -- One hand-over or removal at a table at a time, and the person read again once it is this one's turn.
  perform 1 from public.tables where id = who.table_id for update;
  select * into who from public.members where id = m for update;
  if not public.is_main_owner(who.table_id) then
    raise exception 'only the owner can hand the table over';
  end if;
  me := public.my_member_id(who.table_id);
  if who.id = me then
    raise exception 'you already own this table';
  end if;
  if who.removed_at is not null or who.role not in ('developer', 'owner') then
    raise exception 'the table can only be handed to a developer or co-owner who is at it';
  end if;
  -- The one handing over stays an owner (a co-owner), so a hand-over made by mistake is one press to undo.
  update public.members set role = 'owner' where id = me;
  update public.members set role = 'owner' where id = who.id;
  update public.tables set main_owner = who.id where id = who.table_id;
  perform public.log_activity(who.table_id, me, 'table.handed_over', who.id, jsonb_build_object('name', who.display_name));
end;
$$;
