-- Changing your mind about what you just sent (16 Dec 2026, from his list of what Claude Code has and Longtable lacks):
-- a person may change the words of their own message, or take it back, until an AI has started on it. "Started" is
-- anything an AI did with it or with what they sent after it in that chat: work, a look, a view, an answer, a reply from
-- the listener, or the message handed to a run already going. Only the listener deciding (or having decided to stay
-- quiet) does not count: its decision is dropped and the message is heard afresh.

-- Whether an AI has started on this message (or on one its writer sent after it in the same chat).
create or replace function public.ai_started_on(m uuid) returns boolean
  language sql stable security definer set search_path to ''
as $$
  select exists (
    select 1 from public.messages me
      join public.messages q on q.chat_id = me.chat_id and q.member_id = me.member_id and q.created_at >= me.created_at and q.kind = 'chat' and not q.by_ai
      join public.jobs j on j.question_id = q.id
     where me.id = m and j.status in ('running', 'done', 'waiting')
       and not (j.kind = 'listen' and (j.status = 'running' or coalesce(j.outcome ->> 'act', 'silent') = 'silent'))
  ) or exists (
    select 1 from public.messages me
      join public.messages q on q.chat_id = me.chat_id and q.member_id = me.member_id and q.created_at >= me.created_at
      join public.delivered_messages d on d.message_id = q.id
     where me.id = m
  );
$$;

-- What was waiting to be done with it is dropped, so the AIs never act on words that are gone.
create or replace function public.forget_unstarted(m uuid) returns void
  language sql security definer set search_path to ''
as $$
  update public.jobs j set status = 'skipped', question_id = null, error = 'its message was changed or taken back'
    from public.messages me, public.messages q
   where me.id = m and q.chat_id = me.chat_id and q.member_id = me.member_id and q.created_at >= me.created_at
     and j.question_id = q.id and (j.status = 'queued' or (j.kind = 'listen' and j.status in ('running', 'done')));
$$;

create or replace function public.edit_message(m uuid, words text) returns jsonb
  language plpgsql security definer set search_path to ''
as $$
declare
  msg public.messages;
  w text := btrim(coalesce(words, ''));
begin
  select * into msg from public.messages where id = m for update;
  if msg.id is null or not public.can_see_chat(msg.chat_id) or msg.member_id is distinct from public.my_member_id(msg.table_id) then
    raise exception 'not yours to change';
  end if;
  if msg.by_ai or msg.kind <> 'chat' then raise exception 'not yours to change'; end if;
  if w = '' then raise exception 'a message needs words'; end if;
  if length(w) > 8000 then raise exception 'too long'; end if;
  if public.ai_started_on(m) then return jsonb_build_object('status', 'started'); end if;
  if w = msg.body then return jsonb_build_object('status', 'same'); end if;
  perform public.forget_unstarted(m);
  update public.messages set body = w, meta = meta || jsonb_build_object('edited', now()) - 'pasted' where id = m;
  -- Heard afresh, as if just sent, where the chat is listened to at all.
  if not msg.no_ai and public.final_seat_now(msg.table_id) is not null
     and exists (select 1 from public.chats ch where ch.id = msg.chat_id and ch.set_up and ch.answers not in ('silent', 'off')) then
    insert into public.listens (chat_id, table_id, since, due_at)
      values (msg.chat_id, msg.table_id, msg.created_at, now() + interval '1.5 seconds')
      on conflict (chat_id) do update set due_at = excluded.due_at, since = least(public.listens.since, excluded.since);
  end if;
  return jsonb_build_object('status', 'edited');
end;
$$;

create or replace function public.take_back_message(m uuid) returns jsonb
  language plpgsql security definer set search_path to ''
as $$
declare
  msg public.messages;
begin
  select * into msg from public.messages where id = m for update;
  if msg.id is null or not public.can_see_chat(msg.chat_id) or msg.member_id is distinct from public.my_member_id(msg.table_id) then
    raise exception 'not yours to take back';
  end if;
  if msg.by_ai or msg.kind <> 'chat' then raise exception 'not yours to take back'; end if;
  if public.ai_started_on(m) then return jsonb_build_object('status', 'started'); end if;
  perform public.forget_unstarted(m);
  delete from public.messages where id = m;
  return jsonb_build_object('status', 'gone');
end;
$$;

-- The room hears a changed message and one taken back, live, on the chat's own channel.
create or replace function public.broadcast_message_gone() returns trigger
  language plpgsql security definer set search_path to ''
as $$
begin
  perform realtime.send(jsonb_build_object('table', 'messages', 'record', jsonb_build_object('id', old.id, 'chat_id', old.chat_id, 'deleted', true)),
    'UPDATE', public.chat_topic(old.table_id, old.chat_id), true);
  return null;
end;
$$;
drop trigger if exists messages_edited_broadcast on public.messages;
create trigger messages_edited_broadcast after update of body on public.messages for each row
  when (old.body is distinct from new.body) execute function public.broadcast_message();
drop trigger if exists messages_gone_broadcast on public.messages;
create trigger messages_gone_broadcast after delete on public.messages for each row execute function public.broadcast_message_gone();

revoke all on function public.ai_started_on(uuid) from public, anon, authenticated;
revoke all on function public.forget_unstarted(uuid) from public, anon, authenticated;
revoke all on function public.broadcast_message_gone() from public, anon, authenticated;
revoke all on function public.edit_message(uuid, text) from public, anon;
revoke all on function public.take_back_message(uuid) from public, anon;
grant execute on function public.edit_message(uuid, text) to authenticated;
grant execute on function public.take_back_message(uuid) to authenticated;
