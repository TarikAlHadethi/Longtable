-- Shared notes: what makes each person's AI worth asking, kept where the others can read it while that person is away.
-- An AI works only for its own person, so a teammate's AI can no longer be asked for its view. Instead, as each AI
-- finishes something for its own person it adds a line or two about the project (what was decided and why, what is half
-- done, what is already checked) and drops lines that stopped being true. A teammate's AI is handed those lines with
-- its own person's request. When the person writes again, their own AI, on their own plan, checks the answers that
-- used its notes meanwhile, and speaks only when something in them is wrong or missing.
-- Nothing said in a private chat or one no AI hears becomes a note, and a person can turn their notes off.

alter table public.members add column share_notes boolean not null default true;

create table public.shared_notes (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.tables(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 300),
  created_at timestamptz not null default now()
);
create index shared_notes_member_idx on public.shared_notes (member_id, created_at);
create index shared_notes_table_idx on public.shared_notes (table_id);
alter table public.shared_notes enable row level security;
revoke all on public.shared_notes from anon, authenticated;

-- How far each person's AI has checked the answers that used its notes, per chat.
create table public.notes_checked (
  member_id uuid not null references public.members(id) on delete cascade,
  chat_id uuid not null references public.chats(id) on delete cascade,
  at timestamptz not null,
  primary key (member_id, chat_id)
);
create index notes_checked_chat_idx on public.notes_checked (chat_id);
alter table public.notes_checked enable row level security;
revoke all on public.notes_checked from anon, authenticated;

alter table public.jobs add column notes_used jsonb;
alter table public.jobs drop constraint jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check check (kind = any (array['answer', 'view', 'combine', 'intro', 'client', 'work', 'review', 'listen', 'look', 'plan', 'sandbox', 'notes', 'keep', 'catchup']));

-- The answers in a chat that used this person's notes and that their own AI has not looked at yet.
create function public.answers_on_notes(m uuid, c uuid) returns setof public.messages
language sql stable security definer set search_path = '' as $$
  select a.* from public.messages a
   where a.chat_id = c and a.by_ai and a.kind = 'answer' and not a.no_ai and a.member_id <> m
     and coalesce(a.meta -> 'notes_from', '[]'::jsonb) ? m::text
     and a.created_at > coalesce((select k.at from public.notes_checked k where k.member_id = m and k.chat_id = c), now() - interval '7 days')
     and a.created_at > now() - interval '7 days'
   order by a.created_at desc limit 5;
$$;
revoke all on function public.answers_on_notes(uuid, uuid) from public, anon, authenticated;

-- What a job is handed: its own notes, each teammate's, and the answers that used its own while its person was away.
create function public.runner_teammates(token text, job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
begin
  select * into j from public.jobs where id = job and member_id = c.member_id and status = 'running';
  if not found or j.kind not in ('look', 'answer', 'work', 'catchup') then
    return null;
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
revoke all on function public.runner_teammates(text, uuid) from public;
grant execute on function public.runner_teammates(text, uuid) to anon;

-- Told just before a job's answer: the lines it adds and drops, whose notes the answer used, whether it was talked
-- over, and that the answers given meanwhile were looked at.
create function public.runner_notes(token text, job uuid, add_ text[] default '{}', drop_ uuid[] default '{}', used uuid[] default '{}', talked boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  line text;
  n integer := 0;
begin
  select * into j from public.jobs where id = job and member_id = c.member_id and status = 'running';
  if not found or j.kind not in ('look', 'answer', 'work', 'catchup') then
    return 0;
  end if;
  update public.jobs set notes_used = jsonb_build_object('talked', coalesce(talked, false), 'from',
      (select coalesce(jsonb_agg(m.id), '[]'::jsonb) from public.members m
        where m.id = any(used) and m.table_id = j.table_id and m.id <> c.member_id and m.share_notes))
   where id = j.id;
  if j.chat_id is not null then
    insert into public.notes_checked (member_id, chat_id, at) values (c.member_id, j.chat_id, coalesce(j.started_at, now()))
      on conflict (member_id, chat_id) do update set at = greatest(public.notes_checked.at, excluded.at);
  end if;
  delete from public.shared_notes where member_id = c.member_id and id = any(drop_);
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
revoke all on function public.runner_notes(text, uuid, text[], uuid[], uuid[], boolean) from public;
grant execute on function public.runner_notes(text, uuid, text[], uuid[], uuid[], boolean) to anon;

-- An answer carries whose notes it used, for the line over it and for that person's own AI to check.
create function public.mark_notes_used() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  u jsonb;
begin
  if new.by_ai and new.kind = 'answer' and new.meta ? 'job' then
    select j.notes_used into u from public.jobs j where j.id::text = new.meta ->> 'job';
    if jsonb_array_length(coalesce(u -> 'from', '[]'::jsonb)) > 0 then
      new.meta := new.meta || jsonb_build_object('notes_from', u -> 'from', 'talked', coalesce((u ->> 'talked')::boolean, false));
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.mark_notes_used() from public, anon, authenticated;
create trigger messages_mark_notes before insert on public.messages for each row execute function public.mark_notes_used();

-- They wrote, and nothing was wanted of their AI: if answers used its notes meanwhile, it looks those over. When
-- something is wanted, the run that answers them is handed the same answers instead (runner_teammates), so it never
-- speaks twice. Always on their own message, so it is their own AI, at work for them.
create function public.catch_up_after_hearing() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.outcome ->> 'act', 'silent') in ('silent', 'reply')
     and exists (select 1 from public.answers_on_notes(new.member_id, new.chat_id))
     and not exists (select 1 from public.jobs o where o.chat_id = new.chat_id and o.member_id = new.member_id and o.kind in ('look', 'answer', 'work', 'catchup')
                       and o.status in ('queued', 'running', 'waiting') and not o.early)
     and exists (select 1 from public.members m where m.id = new.member_id and m.share_notes)
     and exists (select 1 from public.connections cn where cn.member_id = new.member_id and cn.revoked_at is null and cn.kind = 'claude'
                   and cn.last_seen > now() - interval '60 seconds' and public.version_at_least(cn.limits ->> 'version', array[0, 1, 103])) then
    insert into public.jobs (table_id, chat_id, member_id, question_id, kind) values (new.table_id, new.chat_id, new.member_id, new.question_id, 'catchup');
  end if;
  return null;
end;
$$;
revoke all on function public.catch_up_after_hearing() from public, anon, authenticated;
create trigger jobs_catch_up after update of status on public.jobs for each row
  when (new.kind = 'listen' and new.status = 'done' and old.status is distinct from new.status and new.question_id is not null and new.chat_id is not null)
  execute function public.catch_up_after_hearing();

-- What it found: words when something was wrong or missing, nothing at all otherwise.
create function public.runner_caught_up(token text, job uuid, words text, info jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  clean text := btrim(public.hide_secrets(left(coalesce(words, ''), 4000)));
  msg uuid;
begin
  select * into j from public.jobs where id = job for update;
  if not found or j.member_id <> c.member_id or j.status <> 'running' or j.kind <> 'catchup' then
    raise exception 'this job is not yours to finish';
  end if;
  if clean <> '' then
    insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta)
      values (j.table_id, j.chat_id, j.member_id, clean, true, 'answer',
              jsonb_build_object('job', j.id, 'part', 'catchup', 'read', public.kept_line(info ->> 'read', 300), 'model', public.kept_line(info ->> 'model', 80),
                'sources', public.kept_list(info -> 'sources', 40)))
      returning id into msg;
    perform public.log_activity(j.table_id, j.member_id, 'ai.catchup', msg, jsonb_build_object('job', j.id));
  end if;
  update public.jobs set status = 'done', result_message_id = msg, finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage') where id = j.id;
  return msg;
end;
$$;
revoke all on function public.runner_caught_up(text, uuid, text, jsonb) from public;
grant execute on function public.runner_caught_up(text, uuid, text, jsonb) to anon;

-- For the AI's window: what an AI has shared, for anyone on the team, and whether its person shares at all.
create function public.notes_shared_by(m uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', mem.share_notes, 'notes', case when mem.share_notes or mem.id = public.my_member_id(mem.table_id) then
           (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.created_at, 'body', n.body) order by n.created_at desc), '[]'::jsonb) from public.shared_notes n where n.member_id = mem.id)
         else '[]'::jsonb end)
    from public.members mem where mem.id = m and mem.removed_at is null and public.is_team(mem.table_id);
$$;
revoke all on function public.notes_shared_by(uuid) from public, anon;
grant execute on function public.notes_shared_by(uuid) to authenticated;

-- One switch, the person's own. Off removes what was shared: it is not kept for later.
create function public.set_share_notes(t uuid, on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_member_id(t);
begin
  if me is null or not public.is_team(t) then
    raise exception 'only someone on the team has notes to share';
  end if;
  update public.members set share_notes = coalesce(on_, true) where id = me;
  if not coalesce(on_, true) then
    delete from public.shared_notes where member_id = me;
  end if;
end;
$$;
revoke all on function public.set_share_notes(uuid, boolean) from public, anon;
grant execute on function public.set_share_notes(uuid, boolean) to authenticated;

-- Two small changes to functions from before: looking over earlier answers does not count as an AI having started on
-- a message (it can still be edited or taken back), and Download everything carries the shared notes.
do $do$
declare
  def text;
  was text;
begin
  was := pg_get_functiondef('public.ai_started_on(uuid)'::regprocedure);
  def := replace(was, 'and not (j.kind = ''listen'' and', 'and j.kind <> ''catchup'' and not (j.kind = ''listen'' and');
  if def = was then raise exception 'ai_started_on is not as expected'; end if;
  execute def;
  was := pg_get_functiondef('public.export_table(uuid)'::regprocedure);
  def := replace(was, '''notes'', (select coalesce(jsonb_agg(to_jsonb(n)', '''shared_notes'', (select coalesce(jsonb_agg(to_jsonb(sn) order by sn.created_at), ''[]'') from public.shared_notes sn where sn.table_id = t),' || chr(10) || '    ''notes'', (select coalesce(jsonb_agg(to_jsonb(n)');
  if def = was then raise exception 'export_table is not as expected'; end if;
  execute def;
end;
$do$;
