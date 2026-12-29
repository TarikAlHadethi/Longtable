-- Shared notes from what people say to each other: a person's own AI, having listened to a message, notes what their
-- teammates' AIs would get wrong without it, even when nobody asked an AI anything. Same limits as before: only their own,
-- never from a private chat or one no AI hears, keys hidden, thirty at most.
create or replace function public.runner_teammates(token text, job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
begin
  -- What was heard is looked over just after the decision, which is never held back for it.
  select * into j from public.jobs where id = job and member_id = c.member_id
     and (status = 'running' or (kind = 'listen' and status = 'done' and finished_at > now() - interval '5 minutes'));
  if not found or j.kind not in ('look', 'answer', 'work', 'catchup', 'listen') then
    return null;
  end if;
  -- Listening only picks out what is worth noting, so it is handed no one else's notes.
  if j.kind = 'listen' then
    return jsonb_build_object('others', '[]'::jsonb, 'away', '[]'::jsonb,
      'keeps', (select m.share_notes from public.members m where m.id = c.member_id)
               and not exists (select 1 from public.chats ch where ch.id = j.chat_id and (ch.private or ch.answers = 'off')),
      'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'body', n.body) order by n.created_at), '[]'::jsonb)
                 from public.shared_notes n where n.member_id = c.member_id));
  end if;
  return jsonb_build_object(
    -- Whether what it learns here may become a note at all.
    'keeps', (select m.share_notes from public.members m where m.id = c.member_id)
             and not exists (select 1 from public.chats ch where ch.id = j.chat_id and (ch.private or ch.answers = 'off')),
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'body', n.body) order by n.created_at), '[]'::jsonb)
               from public.shared_notes n where n.member_id = c.member_id),
    'others', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.display_name, 'notes',
                  (select jsonb_agg(jsonb_build_object('at', n.created_at, 'body', n.body) order by n.created_at) from public.shared_notes n where n.member_id = m.id)) order by m.created_at), '[]'::jsonb)
                 from public.members m
                where m.table_id = j.table_id and m.id <> c.member_id and m.role in ('owner', 'developer') and m.removed_at is null and m.share_notes
                  and exists (select 1 from public.shared_notes n where n.member_id = m.id)),
    'away', (select coalesce(jsonb_agg(jsonb_build_object('at', a.created_at, 'name', w.display_name, 'body', a.body,
                'asked', (select q.body from public.jobs aj join public.messages q on q.id = aj.question_id where aj.result_message_id = a.id limit 1)) order by a.created_at), '[]'::jsonb)
               from public.answers_on_notes(c.member_id, j.chat_id) a join public.members w on w.id = a.member_id));
end;
$$;
create or replace function public.runner_notes(token text, job uuid, add_ text[] default '{}', drop_ uuid[] default '{}', used uuid[] default '{}', talked boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  line text;
  n integer := 0;
begin
  -- The listener's come just after its decision, which is never held back for them.
  select * into j from public.jobs where id = job and member_id = c.member_id
     and (status = 'running' or (kind = 'listen' and status = 'done' and finished_at > now() - interval '5 minutes'));
  if not found or j.kind not in ('look', 'answer', 'work', 'catchup', 'listen') then
    return 0;
  end if;
  if j.kind <> 'listen' then
  update public.jobs set notes_used = jsonb_build_object('talked', coalesce(talked, false), 'from',
      (select coalesce(jsonb_agg(m.id), '[]'::jsonb) from public.members m
        where m.id = any(used) and m.table_id = j.table_id and m.id <> c.member_id and m.share_notes))
   where id = j.id;
  if j.chat_id is not null then
    insert into public.notes_checked (member_id, chat_id, at) values (c.member_id, j.chat_id, coalesce(j.started_at, now()))
      on conflict (member_id, chat_id) do update set at = greatest(public.notes_checked.at, excluded.at);
  end if;
  delete from public.shared_notes where member_id = c.member_id and id = any(drop_);
  end if;
  if not (select m.share_notes from public.members m where m.id = c.member_id)
     or exists (select 1 from public.chats ch where ch.id = j.chat_id and (ch.private or ch.answers = 'off')) then
    return 0;
  end if;
  foreach line in array coalesce(add_[1:3], '{}') loop
    line := left(btrim(regexp_replace(public.hide_secrets(left(coalesce(line, ''), 1000)), '\s+', ' ', 'g')), 300);
    continue when char_length(line) < 8 or exists (select 1 from public.shared_notes s where s.member_id = c.member_id and lower(s.body) = lower(line));
    insert into public.shared_notes (table_id, member_id, body) values (c.table_id, c.member_id, line);
    n := n + 1;
  end loop;
  -- The newest thirty: what still matters is written again, the rest goes.
  delete from public.shared_notes where id in (select s.id from public.shared_notes s where s.member_id = c.member_id order by s.created_at desc, s.id offset 30);
  return n;
end;
$$;

update public.connect_release set version = '0.1.106';
