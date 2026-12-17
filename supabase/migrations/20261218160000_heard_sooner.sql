-- Heard sooner (18 Dec 2026, item 18 of his list, a faster start): a message is heard after 0.7 s of quiet, not 1.5 s.
-- The wait only gathers a burst of lines into one listen; people rarely send a second line inside a second. Built from
-- the live definitions of hear_message and edit_message, with only that interval changed.

CREATE OR REPLACE FUNCTION public.hear_message() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.by_ai or new.no_ai or new.kind <> 'chat' or coalesce(current_setting('longtable.asked', true), '') = '1' then
    return null;
  end if;
  if public.final_seat_now(new.table_id) is null then
    return null;
  end if;
  if exists (select 1 from public.chats ch where ch.id = new.chat_id and (not ch.set_up or ch.answers in ('silent', 'off'))) then
    return null;
  end if;
  insert into public.listens (chat_id, table_id, since, due_at)
    values (new.chat_id, new.table_id, new.created_at, now() + interval '0.7 seconds')
    on conflict (chat_id) do update set due_at = excluded.due_at, since = least(public.listens.since, excluded.since);
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION public.edit_message(m uuid, words text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
      values (msg.chat_id, msg.table_id, msg.created_at, now() + interval '0.7 seconds')
      on conflict (chat_id) do update set due_at = excluded.due_at, since = least(public.listens.since, excluded.since);
  end if;
  return jsonb_build_object('status', 'edited');
end;
$$;

