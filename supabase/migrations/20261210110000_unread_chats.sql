-- How many messages each person has not read in each chat they can see, for the number beside it in the sidebar
-- (10 Dec 2026). Where each person has read to is kept per chat, so it clears on every device; an AI's answer counts,
-- a person's own message never does, and neither does what the AIs say among themselves (views). Live arrivals are
-- counted by the page itself from the messages it already hears.

create table if not exists public.chat_reads (
  member_id uuid not null references public.members(id) on delete cascade,
  chat_id uuid not null references public.chats(id) on delete cascade,
  read_at timestamptz not null,
  primary key (member_id, chat_id)
);
alter table public.chat_reads enable row level security;
revoke all on table public.chat_reads from anon, authenticated;
grant all on table public.chat_reads to service_role;

-- Everyone starts with every chat read, so the numbers count only what is said from now on, not the whole history.
insert into public.chat_reads (member_id, chat_id, read_at)
select m.id, c.id, now()
  from public.members m join public.chats c on c.table_id = m.table_id
 where m.removed_at is null and m.role <> 'client'
on conflict do nothing;

-- This person has read the chat up to this moment (never past now, never back).
create or replace function public.chat_read(c uuid, upto timestamptz) returns void
  language plpgsql security definer set search_path to ''
as $$
declare
  t uuid;
  me uuid;
begin
  select table_id into t from public.chats where id = c;
  if t is null or not public.is_team(t) or not public.can_see_chat(c) then raise exception 'not a chat you can see'; end if;
  me := public.my_member_id(t);
  insert into public.chat_reads (member_id, chat_id, read_at)
  values (me, c, least(coalesce(upto, now()), now()))
  on conflict (member_id, chat_id) do update set read_at = greatest(public.chat_reads.read_at, excluded.read_at);
end;
$$;
revoke all on function public.chat_read(uuid, timestamptz) from public, anon;
grant execute on function public.chat_read(uuid, timestamptz) to authenticated;

-- For each chat at the table this person can see, how many messages came since they last read it: people's and the
-- AIs' (an AI's answer to them counts too), never their own, never the AIs' talk among themselves. A chat they have
-- never opened counts from when they joined or it was made, whichever is later. At most 100 each.
create or replace function public.chats_unread(t uuid) returns table(chat uuid, n integer)
  language sql stable security definer set search_path to ''
as $$
  select c.id, (select count(*)::integer from (
      select 1 from public.messages x
       where x.chat_id = c.id and x.kind in ('chat', 'answer', 'client', 'github')
         and x.created_at > coalesce(r.read_at, greatest(me.created_at, c.created_at))
         and (x.by_ai or x.member_id <> me.id)
       limit 100) y)
    from public.members me
    join public.chats c on c.table_id = me.table_id
    left join public.chat_reads r on r.member_id = me.id and r.chat_id = c.id
   where me.table_id = t and me.user_id = auth.uid() and me.removed_at is null and me.role <> 'client'
     and public.can_see_chat(c.id);
$$;
revoke all on function public.chats_unread(uuid) from public, anon;
grant execute on function public.chats_unread(uuid) to authenticated;
