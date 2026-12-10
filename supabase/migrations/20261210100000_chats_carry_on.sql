-- A chat carries on its own work, and finished work can be kept into the project (10 Dec 2026).
-- Found in a real chat: a follow-up the listener called new work started a new branch from main, so the AI could not
-- see the sheet it had just made ("it's on the other chat's branch, it needs merging"). Now a new task starts from the
-- chat's latest work that was not kept yet (tasks.base_branch), and a finished task can be kept into the project's
-- default branch by "Keep it" or, where the table says so, by itself (tables.keep_work; by default on only for a
-- table with no repository of its own). Keeping is done by a connection from 0.1.74 on (job kind 'keep'): git only, no
-- AI; when the two changed the same lines it says so once in the chat.

alter table public.tasks add column if not exists base_branch text;
alter table public.tasks add column if not exists kept text check (kept in ('keeping', 'kept', 'clash', 'failed'));
alter table public.tasks add column if not exists kept_at timestamptz;
alter table public.tasks add column if not exists kept_note text;
alter table public.tables add column if not exists keep_work text check (keep_work in ('auto', 'ask'));

alter table public.jobs drop constraint if exists jobs_kind_check;
alter table public.jobs add constraint jobs_kind_check check (kind = any (array['answer', 'view', 'combine', 'intro', 'client', 'work', 'review', 'listen', 'look', 'plan', 'sandbox', 'notes', 'keep']));

-- Whether finished work at this table is kept by itself: as the table says, else only when it has no repository of
-- its own (pushing to a team's main branch is the team's call).
create or replace function public.keeps_work(t uuid) returns boolean
  language sql stable security definer set search_path to ''
as $$
  select coalesce((select tb.keep_work = 'auto' from public.tables tb where tb.id = t and tb.keep_work is not null),
                  not exists (select 1 from public.table_code tc where tc.table_id = t));
$$;
revoke all on function public.keeps_work(uuid) from public, anon;
grant execute on function public.keeps_work(uuid) to authenticated;

-- Whether a connection reports at least this version: only plain small numbers count, so no report can make the
-- comparison fail for everyone else.
create or replace function public.version_at_least(v text, want integer[]) returns boolean
  language sql immutable set search_path to ''
as $$
  select coalesce(v ~ '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$' and string_to_array(v, '.')::integer[] >= want, false);
$$;

-- Queues the keeping of a finished task. Pressed by someone (asker): on their own Claude, so what goes into the
-- project's main branch goes with their own sign-in; or, for work that only ever stayed on one computer, on that
-- computer (nothing is pushed then). Kept by itself (asker null): only on the computer whose Claude did the work, the
-- one that already pushed its branch. Nothing when it has no change, is kept or is being kept. Only connections from
-- 0.1.74 know how.
create or replace function public.queue_keep(task uuid, asker uuid) returns uuid
  language plpgsql security definer set search_path to ''
as $$
declare
  tk public.tasks;
  seat uuid;
  jid uuid;
  workers uuid[];
  able uuid[];
begin
  select * into tk from public.tasks where id = task for update;
  if not found or tk.status <> 'done' or coalesce(tk.kept, '') in ('keeping', 'kept') then return null; end if;
  select array_agg(distinct w.member_id) into workers from public.jobs w
   where w.task_id = task and w.status = 'done' and coalesce((w.outcome ->> 'changed')::boolean, false);
  if workers is null then return null; end if;
  select array_agg(cn.member_id) into able
    from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer') and m.removed_at is null
   where cn.table_id = tk.table_id and cn.revoked_at is null and cn.kind = 'claude' and public.member_sees_chat(tk.chat_id, cn.member_id)
     and public.version_at_least(cn.limits ->> 'version', array[0, 1, 74]);
  if asker is not null and asker = any(coalesce(able, '{}')) then
    seat := asker;
  elsif coalesce(tk.result, '') ~ ', only on .+''s computer' or asker is null then
    select x into seat from unnest(workers) x where x = any(coalesce(able, '{}')) limit 1;
  end if;
  if seat is null then return null; end if;
  insert into public.jobs (table_id, chat_id, member_id, kind, task_id, brief)
    values (tk.table_id, tk.chat_id, seat, 'keep', task, (select display_name from public.members where id = asker))
    returning id into jid;
  update public.tasks set kept = 'keeping', kept_note = null where id = task;
  return jid;
end;
$$;
revoke all on function public.queue_keep(uuid, uuid) from public, anon, authenticated;

-- "Keep it" on a finished task: an owner or developer who can see its chat. A clash or a failure may be tried again.
create or replace function public.keep_task(task uuid) returns uuid
  language plpgsql security definer set search_path to ''
as $$
declare
  tk public.tasks;
  me uuid;
  jid uuid;
begin
  select * into tk from public.tasks where id = task;
  if not found or not public.is_team(tk.table_id) or not public.can_see_chat(tk.chat_id) then
    raise exception 'that is not yours to keep';
  end if;
  me := public.my_member_id(tk.table_id);
  if not exists (select 1 from public.members m where m.id = me and m.role in ('owner', 'developer')) then
    raise exception 'that is not yours to keep';
  end if;
  if tk.status <> 'done' then raise exception 'it is not finished yet'; end if;
  if tk.kept = 'kept' then raise exception 'it is already kept'; end if;
  if tk.kept = 'keeping' then return null; end if;
  if tk.kept in ('clash', 'failed') then update public.tasks set kept = null where id = task; end if;
  jid := public.queue_keep(task, me);
  if jid is null then
    raise exception 'turn your Claude on to keep it (Longtable 0.1.74 or later): it goes into the project with your own sign-in';
  end if;
  perform public.log_activity(tk.table_id, me, 'task.keep', task, '{}'::jsonb);
  return jid;
end;
$$;
revoke all on function public.keep_task(uuid) from public, anon;
grant execute on function public.keep_task(uuid) to authenticated;

-- The table's choice: keep finished work by itself, or only when someone presses Keep it.
create or replace function public.set_keep_work(t uuid, mode text) returns void
  language plpgsql security definer set search_path to ''
as $$
begin
  if not public.may(t, 'settings') then raise exception 'only someone who may change settings can change that'; end if;
  if mode not in ('auto', 'ask') then raise exception 'auto or ask'; end if;
  update public.tables set keep_work = mode where id = t;
  perform public.log_activity(t, public.my_member_id(t), 'table.keep_work', t, jsonb_build_object('mode', mode));
end;
$$;
revoke all on function public.set_keep_work(uuid, text) from public, anon;
grant execute on function public.set_keep_work(uuid, text) to authenticated;

create or replace function public.start_round(t uuid, c uuid, q uuid, me uuid, task uuid DEFAULT NULL::uuid, title text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  seats uuid[];
  final uuid;
  offline text;
  online_seat uuid;
  r uuid := gen_random_uuid();
  s uuid;
  worker uuid;
  claudes integer;
  name text;
begin
  select array_agg(cn.member_id order by cn.created_at) into seats
    from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer') and public.member_sees_chat(c, m.id)
   where cn.table_id = t and cn.revoked_at is null;
  if seats is null then
    return jsonb_build_object('message_id', q, 'answered_by', null);
  end if;

  if task is null then
    name := btrim(public.hide_secrets(coalesce(nullif(btrim(title), ''), (select left(split_part(m.body, E'\n', 1), 70) from public.messages m where m.id = q), 'Work')));
    task := gen_random_uuid();
    -- A chat carries on its own work: a new task starts from the chat's latest work that changed something, unless
    -- that was kept into the project already, so a follow-up the listener called new still sees what was just made.
    insert into public.tasks (id, table_id, chat_id, member_id, title, branch, base_branch)
      values (task, t, c, me, left(coalesce(nullif(name, ''), 'Work'), 120),
              'longtable/' || coalesce(nullif(btrim(left(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), 40), '-'), ''), 'work') || '-' || left(task::text, 8),
              (select case when coalesce(tk.kept, '') = 'kept' then null else tk.branch end from public.tasks tk
                where tk.chat_id = c and tk.status <> 'stopped'
                  and exists (select 1 from public.jobs w where w.task_id = tk.id and w.status = 'done' and coalesce((w.outcome ->> 'changed')::boolean, false))
                order by tk.created_at desc limit 1));
  else
    update public.tasks set status = 'working', finished_at = null where id = task;
  end if;

  select cn.member_id into online_seat
    from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer') and public.member_sees_chat(c, m.id)
   where cn.table_id = t and cn.revoked_at is null and cn.last_seen > now() - interval '60 seconds'
   order by cn.created_at limit 1;
  select coalesce(tb.final_seat, tb.main_owner), tb.when_final_offline
    into final, offline from public.tables tb where tb.id = t;
  if not (final = any (seats)) then
    final := coalesce(online_seat, seats[1]);
  elsif offline = 'next' and online_seat is not null and not exists (
      select 1 from public.connections cn where cn.member_id = final and cn.revoked_at is null
        and cn.last_seen > now() - interval '60 seconds') then
    final := online_seat;
  end if;

  if array_length(seats, 1) = 1 then
    insert into public.jobs (table_id, chat_id, member_id, question_id, kind, task_id) values (t, c, final, q, 'answer', task);
    perform public.log_activity(t, me, 'table.asked', q, jsonb_build_object('answered_by', final, 'task', task));
    return jsonb_build_object('message_id', q, 'answered_by', final, 'task', task);
  end if;

  select cn.member_id into worker
    from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer') and public.member_sees_chat(c, m.id)
   where cn.table_id = t and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds'
   order by (cn.member_id = me) desc, cn.created_at limit 1;
  select count(distinct cn.member_id) into claudes
    from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer') and public.member_sees_chat(c, m.id)
   where cn.table_id = t and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds';
  if worker is not null then
    foreach s in array seats loop
      -- Only an AI that is on right now is asked for its view: one whose computer is closed would hold everyone up.
      if s <> worker and exists (select 1 from public.connections cn where cn.member_id = s and cn.revoked_at is null and cn.last_seen > now() - interval '60 seconds') then
        insert into public.jobs (table_id, chat_id, member_id, question_id, kind, round, task_id) values (t, c, s, q, 'view', r, task);
      end if;
    end loop;
    -- With another Claude there to hand parts to, the work starts with a plan.
    insert into public.jobs (table_id, chat_id, member_id, question_id, kind, round, status, task_id)
      values (t, c, worker, q, case when claudes >= 2 then 'plan' else 'work' end, r, 'waiting', task);
    perform public.log_activity(t, me, 'table.asked', q, jsonb_build_object('answered_by', final, 'worker', worker, 'round', r, 'task', task));
    return jsonb_build_object('message_id', q, 'answered_by', final, 'worker', worker, 'round', r, 'task', task);
  end if;

  foreach s in array seats loop
    if s <> final and exists (select 1 from public.connections cn where cn.member_id = s and cn.revoked_at is null and cn.last_seen > now() - interval '60 seconds') then
      insert into public.jobs (table_id, chat_id, member_id, question_id, kind, round, task_id) values (t, c, s, q, 'view', r, task);
    end if;
  end loop;
  insert into public.jobs (table_id, chat_id, member_id, question_id, kind, round, status, task_id)
    values (t, c, final, q, 'combine', r, 'waiting', task);
  perform public.log_activity(t, me, 'table.asked', q, jsonb_build_object('answered_by', final, 'round', r, 'task', task));
  return jsonb_build_object('message_id', q, 'answered_by', final, 'round', r, 'task', task);
end;
$$;

create or replace function public.runner_claim(token text, lane text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  q public.messages;
  history jsonb;
  views jsonb := '[]'::jsonb;
  related jsonb := '[]'::jsonb;
  pinned jsonb;
begin
  select * into j from public.jobs
    where member_id = c.member_id
      and (status = 'queued' or (status = 'running' and lease_until < now()))
      and attempts < 3
      and (kind not in ('work', 'plan', 'sandbox') or c.kind = 'claude')
      and (chat_id is null or public.member_sees_chat(chat_id, member_id))
      -- Keeping finished work is known only to connections from 0.1.74 on.
      and (kind <> 'keep' or public.version_at_least(c.limits ->> 'version', array[0, 1, 74]))
      and case lane when 'heavy' then kind in ('work', 'answer', 'sandbox') when 'light' then kind not in ('work', 'answer', 'sandbox')
               else kind in ('answer', 'view', 'combine', 'intro', 'client') end
    order by (kind in ('client', 'listen')) desc, (kind = 'sandbox'), (kind in ('combine', 'work', 'review')) desc, created_at
    limit 1
    for update skip locked;
  if not found then
    return null;
  end if;
  update public.jobs
     set status = 'running', attempts = attempts + 1, lease_until = now() + (case when j.kind in ('work', 'sandbox') then interval '12 minutes' when j.kind = 'listen' then interval '90 seconds' when j.kind = 'look' then interval '2 minutes' else interval '5 minutes' end),
         connection_id = c.id, started_at = now()
   where id = j.id;
  if j.kind = 'client' then
    -- A team AI that reads the code for a client's question reads it where the team keeps it. A client's own
    -- assistant is never told where the code is.
    return public.client_job_payload(j) || case when exists (select 1 from public.members mm where mm.id = c.member_id and mm.role <> 'client')
      then jsonb_build_object('repo', (select tc.repo_url from public.table_code tc where tc.table_id = j.table_id), 'use_repo', c.use_repo) else '{}'::jsonb end;
  end if;
  if j.kind = 'sandbox' then
    -- A client's copy is a branch of the team's repository too.
    return public.sandbox_job_payload(j) || jsonb_build_object('repo', (select tc.repo_url from public.table_code tc where tc.table_id = j.table_id), 'use_repo', c.use_repo);
  end if;
  if j.kind = 'keep' then
    -- Only what git needs: the task's branch, and who asked for it to be kept.
    return jsonb_build_object('job_id', j.id, 'kind', 'keep', 'table_id', j.table_id, 'chat_id', j.chat_id, 'task_id', j.task_id,
      'branch', (select x.branch from public.tasks x where x.id = j.task_id),
      'title', (select x.title from public.tasks x where x.id = j.task_id),
      'me', (select display_name from public.members where id = c.member_id),
      'who', j.brief,
      -- Kept by itself into a shared repository only when the table chose that, not by default.
      'chosen', coalesce((select tb.keep_work = 'auto' from public.tables tb where tb.id = j.table_id), false),
      -- The commit the task finished at, so later pushes to its branch are not swept in.
      'at', (select substring(x.result from '@ ([0-9a-f]{7,40})') from public.tasks x where x.id = j.task_id),
      'repo', (select tc.repo_url from public.table_code tc where tc.table_id = j.table_id), 'use_repo', c.use_repo);
  end if;
  select * into q from public.messages where id = j.question_id;

  select coalesce(jsonb_agg(x order by x.created_at), '[]'::jsonb) into history from (
    -- Each message's id, and for an AI's answer the job that wrote it, so a session can tell what it already has.
    select m.id, m.created_at,
           -- The listener sees what was attached to each message, by name, or a short "what about this" reads as nothing.
           case when j.kind = 'listen' and m.meta ? 'files' then concat_ws(' ', nullif(m.body, ''), '[attached: ' || (select string_agg(f ->> 'name', ', ') from jsonb_array_elements(m.meta -> 'files') f) || ']') else m.body end as body,
           m.by_ai, m.kind = 'client' as client, case when m.kind = 'github' then 'GitHub' else mem.display_name end as name,
           (select jj.id from public.jobs jj where jj.result_message_id = m.id limit 1) as job_id,
           m.meta -> 'pasted' as pasted
      from public.messages m join public.members mem on mem.id = m.member_id
     where m.chat_id = j.chat_id and m.kind in ('chat', 'answer', 'client', 'github') and not m.no_ai
       -- A job with no question of its own (the note-taker's) gets the whole conversation.
       and m.created_at < coalesce(q.created_at, now()) and (j.question_id is null or m.id <> j.question_id)
     order by m.created_at desc
     -- The listener reads only the newest part (24,000 characters); the jobs that answer may read it all.
     limit case when j.kind = 'listen' then 150 else 400 end
  ) x;

  if j.kind in ('combine', 'work', 'review', 'plan') or (j.kind = 'look' and j.round is not null) then
    select coalesce(jsonb_agg(jsonb_build_object('name', mem.display_name, 'view', m.body, 'meta', m.meta) order by m.created_at), '[]'::jsonb)
      into views
      from public.messages m join public.members mem on mem.id = m.member_id
     where m.table_id = j.table_id and m.kind = 'view' and m.meta ->> 'round' = j.round::text;
  end if;

  if q.body is not null then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into related from (
      select ch.name as chat, mem.display_name as name, m.by_ai, m.kind = 'client' as client, m.body,
             ts_rank(m.search, public.loose_query(q.body)) as rank
        from public.messages m
        join public.members mem on mem.id = m.member_id
        join public.chats ch on ch.id = m.chat_id
       where m.table_id = j.table_id and m.kind in ('chat', 'answer', 'client') and m.id <> q.id and not m.no_ai
         and m.search @@ public.loose_query(q.body)
         and m.id not in (select m2.id from public.messages m2 where m2.chat_id = j.chat_id order by m2.created_at desc limit 21)
         and public.member_sees_chat(m.chat_id, c.member_id)
       order by rank desc
       limit 5
    ) x;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'title', n.title, 'body', n.body) order by n.kind desc, n.created_at), '[]'::jsonb)
    into pinned from public.notes n where n.table_id = j.table_id;

  return jsonb_build_object(
    'job_id', j.id,
    'kind', j.kind,
    'table_name', (select name from public.tables where id = j.table_id),
    'chat_id', j.chat_id, 'question_id', j.question_id,
    'chat_name', (select name from public.chats where id = j.chat_id),
    'chat_private', public.chat_is_private(j.chat_id),
    'me', (select display_name from public.members where id = c.member_id),
    'asker', (select display_name from public.members where id = q.member_id),
    -- Whether the one asking is this connection's own person, and has left on that their AI may open places on
    -- their own computer that they point at. Never true for anyone else's message.
    'own_paths', coalesce(q.member_id = c.member_id and c.open_paths, false),
    -- Whether what they point at may also be handed to the other AIs working on the same request.
    'share_paths', coalesce(q.member_id = c.member_id and c.open_paths and c.share_paths, false),
    -- What another person's AI read from their own computer and shared for this request. Never this AI's own.
    'materials', (select coalesce(jsonb_agg(jsonb_build_object('from', mem.display_name, 'name', rm.name, 'body', rm.body) order by rm.created_at), '[]'::jsonb)
                    from public.round_materials rm join public.members mem on mem.id = rm.member_id
                   where rm.question_id = q.id and rm.member_id <> c.member_id and mem.removed_at is null
                     and exists (select 1 from public.connections sc where sc.member_id = rm.member_id and sc.revoked_at is null
                                   and sc.open_paths and sc.share_paths)),
    -- What was attached to the message being answered, and to the few before it in the same chat.
    'attachments', (select coalesce(jsonb_agg(x order by x.created_at), '[]'::jsonb) from (
                      select a.id, a.name, a.mime, a.size, a.kind, a.path, l.url, a.created_at, mem.display_name as "from"
                        from public.attachments a join public.attachment_links l on l.attachment_id = a.id
                        join public.messages am on am.id = a.message_id join public.members mem on mem.id = a.member_id
                       where am.chat_id = j.chat_id and am.created_at <= q.created_at and am.created_at > q.created_at - interval '2 hours'
                       order by a.created_at desc limit 8) x),
    -- A message with a "/name" in it (at its start or as a word of its own) runs one of the asker's own AI's commands. Its name, and what it is for only to
    -- the asker's own AI (or for a command every Claude has built in): someone's own commands stay theirs.
    'command', (select jsonb_build_object('name', cmd ->> 'name', 'mine', q.member_id = c.member_id)
                       || case when q.member_id = c.member_id or cmd ->> 'kind' = 'builtin'
                               then jsonb_build_object('about', cmd ->> 'about') else '{}'::jsonb end
                  from public.connections ac, jsonb_array_elements(ac.commands) cmd
                 where ac.member_id = q.member_id and ac.revoked_at is null
                   and public.has_command(q.body) and lower(cmd ->> 'name') = any(public.command_words(q.body))
                 order by array_position(public.command_words(q.body), lower(cmd ->> 'name')), ac.last_seen desc nulls last limit 1),
    -- The pages in this chat, with their newest HTML, so a page can be changed when asked.
    'pages', case when j.kind in ('look', 'answer', 'work', 'combine', 'notes') then public.pages_for_job(j) else '[]'::jsonb end,
    -- The person's own choices for their AI's runs.
    'effort', c.effort, 'fast', c.fast, 'mode', c.mode, 'in_folder', c.in_folder, 'push_anywhere', c.push_anywhere, 'browser', c.browser, 'use_repo', c.use_repo,
    -- Where the team shares its code, as the owner set it: the connection reads and lands work there when its own
    -- copy of the project knows that repository.
    'repo', (select tc.repo_url from public.table_code tc where tc.table_id = j.table_id),
    -- The person runs their AI as their full Claude Code (their own rules, approvals on their screen), and only for
    -- their own request: a teammate's or a client's message never drives their full Claude Code.
    'full', coalesce(c.kind = 'claude' and c.full_claude and q.member_id = c.member_id and j.kind not in ('intro', 'combine'), false),
    'question', case when j.kind = 'listen' and q.meta ? 'files' then concat_ws(' ', nullif(q.body, ''), '[attached: ' || (select string_agg(f ->> 'name', ', ') from jsonb_array_elements(q.meta -> 'files') f) || ']') else q.body end, 'question_pasted', q.meta -> 'pasted',
    'history', history,
    'views', views,
    'stage', j.stage,
    'brief', j.brief,
    'reference', (select tk.reference from public.tasks tk where tk.id = j.task_id),
    'task_title', (select tk.title from public.tasks tk where tk.id = j.task_id),
    'branch', (select tk.branch from public.tasks tk where tk.id = j.task_id),
    'base_branch', (select tk.base_branch from public.tasks tk where tk.id = j.task_id),
    -- The chat's latest work not kept into the project yet, so a question in the chat reads what was just made.
    'chat_branch', (select case when coalesce(tk.kept, '') = 'kept' then null else tk.branch end from public.tasks tk
                     where tk.chat_id = j.chat_id and tk.status <> 'stopped'
                       and exists (select 1 from public.jobs w where w.task_id = tk.id and w.status = 'done' and coalesce((w.outcome ->> 'changed')::boolean, false))
                     order by tk.created_at desc limit 1),
    'team', (select coalesce(jsonb_agg(distinct mem.display_name), '[]'::jsonb)
               from public.connections cn join public.members mem on mem.id = cn.member_id and mem.role in ('owner', 'developer')
              where cn.table_id = j.table_id and cn.revoked_at is null and cn.kind = 'claude'
                and cn.last_seen > now() - interval '60 seconds' and cn.member_id <> c.member_id
                and (j.chat_id is null or public.member_sees_chat(j.chat_id, cn.member_id))),
    -- Who is at the table, and what its clients have asked for that is still open: plain facts every AI here may
    -- need, the quick listener most of all.
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', mem.display_name, 'role', mem.role,
                 'ai', (select cn.kind from public.connections cn where cn.member_id = mem.id and cn.revoked_at is null
                          and cn.last_seen > now() - interval '60 seconds' order by cn.last_seen desc limit 1)) order by mem.created_at), '[]'::jsonb)
                 from public.members mem where mem.table_id = j.table_id and mem.removed_at is null),
    'requests', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
                   select mem.display_name as "from", left(r.title, 160) as title, r.status, r.created_at
                     from public.requests r join public.members mem on mem.id = r.member_id
                    where r.table_id = j.table_id and r.status not in ('done', 'decided')
                    order by r.created_at desc limit 15) x),
    'tasks', (select coalesce(jsonb_agg(x order by x.created_at), '[]'::jsonb) from (
                select tk.id, tk.title, tk.status, tk.created_at, mem.display_name as asked_by,
                       (select ch.name from public.chats ch where ch.id = tk.chat_id) as chat
                  from public.tasks tk left join public.members mem on mem.id = tk.member_id
                 where tk.table_id = j.table_id and (tk.status = 'working' or tk.created_at > now() - interval '3 days')
                   and public.member_sees_chat(tk.chat_id, c.member_id)
                 order by tk.created_at desc limit 8) x),
    'worker', (select mem.display_name from public.jobs w join public.members mem on mem.id = w.member_id where w.round = j.round and w.kind = 'work' limit 1),
    'work_read', (select m.meta ->> 'read' from public.jobs w join public.messages m on m.id = w.result_message_id
                   where w.round = j.round and w.kind = 'work' and w.status = 'done' and coalesce((w.outcome ->> 'changed')::boolean, false)
                   order by w.stage desc limit 1),
    'related', related,
    'pinned', pinned);
end;
$$;

create or replace function public.runner_finish(token text, job uuid, answer text, info jsonb DEFAULT '{}'::jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  looker uuid;
  c public.connections := public.connection_for(token);
  j public.jobs;
  sb public.sandboxes;
  msg uuid;
  clean text := public.hide_secrets(left(coalesce(answer, ''), 8000));
  who text;
  kind_out text;
  meta jsonb;
  line public.client_lines;
  passing boolean;
  req uuid;
  act text;
  q public.messages;
  parts jsonb := '[]'::jsonb;
  p jsonb;
  target uuid;
  matches integer;
  mine text;
  tk uuid;
  rnd uuid;
  ch public.sandbox_changes;
begin
  select round into rnd from public.jobs where id = job;
  if rnd is not null then
    perform pg_advisory_xact_lock(hashtext(rnd::text));
  end if;
  select * into j from public.jobs where id = job for update;
  if not found or j.member_id <> c.member_id or j.status <> 'running' then
    raise exception 'this job is not yours to finish';
  end if;

  if j.kind = 'keep' then
    update public.jobs set status = 'done', finished_at = now(), lease_until = null where id = j.id;
    -- Kept by itself, but not now: left as finished work with Keep it under it, nothing said.
    if coalesce((info ->> 'waiting')::boolean, false) then
      update public.tasks set kept = null where id = j.task_id;
      return null;
    end if;
    if coalesce((info ->> 'kept')::boolean, false) then
      update public.tasks set kept = 'kept', kept_at = now(), kept_note = public.hide_secrets(left(coalesce(info ->> 'into', ''), 200)) where id = j.task_id;
    else
      update public.tasks set kept = case when coalesce((info ->> 'clash')::boolean, false) then 'clash' else 'failed' end,
             kept_note = public.hide_secrets(left(coalesce(nullif(btrim(clean), ''), 'it could not be kept'), 300)) where id = j.task_id;
      -- Said once in the chat, plainly, so whoever is there knows it needs someone to put the two together.
      if btrim(clean) <> '' and j.chat_id is not null then
        insert into public.messages (table_id, chat_id, member_id, kind, body, by_ai, meta)
          values (j.table_id, j.chat_id, j.member_id, 'answer', left(clean, 2000), true, jsonb_build_object('part', 'keep', 'task', j.task_id))
          returning id into msg;
      end if;
    end if;
    perform public.log_activity(j.table_id, j.member_id, 'task.kept', j.task_id, jsonb_build_object('job', j.id, 'kept', coalesce((info ->> 'kept')::boolean, false)));
    return msg;
  end if;

  if j.kind = 'client' then
    -- The team's assistant could not answer from what it has: a team Claude that can read the code answers the
    -- question it wrote, in its own words (stage 1). The client's own words never reach that AI.
    if j.subject is not null and coalesce(j.stage, 0) = 0 and coalesce((info ->> 'look')::boolean, false)
       and btrim(coalesce(info ->> 'ask', '')) <> '' then
      looker := public.client_look_seat(j.table_id);
      if looker is not null then
        update public.jobs set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage') where id = j.id;
        insert into public.jobs (table_id, member_id, kind, line_id, subject, stage, brief)
          values (j.table_id, looker, 'client', j.line_id, j.subject, 1, public.hide_secrets(left(btrim(info ->> 'ask'), 2000)));
        return null;
      end if;
    end if;
    -- Their words were meant for the person on the team talking with them: the assistant says nothing. The line is
    -- marked so their page stops showing the answer forming. Only ever while a person is talking there (team_talking).
    if j.subject is not null and coalesce(j.stage, 0) = 0 and coalesce((info ->> 'quiet')::boolean, false)
       and exists (select 1 from public.client_lines l where l.member_id = j.subject and l.who = 'team' and l.created_at > now() - interval '30 minutes') then
      update public.client_lines set quiet = true where id = j.line_id;
      update public.jobs set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage') where id = j.id;
      return null;
    end if;
    select * into line from public.client_lines where id = j.line_id;
    -- A change for a client's own copy: the team's assistant said so (copy), or a connection from before it could say
    -- so passed on a client who has a copy. Built in the copy like any change they make there; the copy's own words
    -- tell them how it went, so the assistant writes nothing. If the copy cannot take it now, it is passed on.
    if j.subject is not null and coalesce(j.stage, 0) = 0 and line.request_id is null
       and exists (select 1 from public.sandboxes s where s.member_id = j.subject and s.mode = 'sandbox')
       and (coalesce((info ->> 'copy')::boolean, false)
            or (not (info ? 'copy') and coalesce((info ->> 'pass_on')::boolean, true))) then
      target := public.copy_seat(j.table_id);
      select count(*)::integer into matches from public.sandbox_changes x where x.member_id = j.subject and x.created_at > now() - interval '24 hours' and not x.test;
      if target is not null and coalesce(matches < (select ts.cap from public.table_sandbox ts where ts.table_id = j.table_id), true) then
        insert into public.sandbox_changes (table_id, member_id, words)
          values (j.table_id, j.subject, coalesce(nullif(btrim(left(public.hide_secrets(info ->> 'change'), 2000)), ''), line.body)) returning * into ch;
        insert into public.jobs (table_id, member_id, kind, change_id) values (j.table_id, target, 'sandbox', ch.id);
        update public.jobs set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage') where id = j.id;
        return null;
      end if;
      -- The copy cannot take it now (no team Claude on, the computer that builds copies is off, or the day's changes
      -- used up): it goes to the team, and the
      -- client is told so instead of "trying it in your copy".
      passing := true;
      clean := case
        when target is not null then 'You''ve used today''s changes for your copy, so I''ve left the team a message about it. You''ll hear back here.'
        when public.copy_builder(j.table_id) is not null then
          (select split_part(m.display_name, ' ', 1) from public.members m where m.id = public.copy_builder(j.table_id))
          || '''s computer is off right now, so I''ve left them a message. You''ll hear back here.'
        else 'The team''s computers are off right now, so I''ve left them a message. You''ll hear back here.' end;
    end if;
    passing := coalesce(passing, false) or (coalesce((info ->> 'pass_on')::boolean, true) and not coalesce((info ->> 'copy')::boolean, false)) or btrim(clean) = '';
    -- Words that already reached the team (nobody's AI was on when they were said) are never passed on twice.
    if line.request_id is not null then
      passing := false;
    end if;
    if passing then
      req := public.pass_on_request(coalesce(j.subject, j.member_id), line.body, public.hide_secrets(left(coalesce(info ->> 'title', ''), 120)), line.id, false);
    end if;
    insert into public.client_lines (table_id, member_id, who, body, request_id, by_table)
      values (j.table_id, coalesce(j.subject, j.member_id), 'assistant',
              coalesce(nullif(btrim(left(clean, 4000)), ''), 'Passed on to the team. You will hear here what they decide.'), req, j.subject is not null)
      returning id into msg;
    update public.jobs
       set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage')
     where id = j.id;
    return msg;
  end if;

  -- A change in a client's sandbox. What the client reads is the plain summary; the files and the rest are the team's.
  -- A copy's newest commit, whenever one is pushed (made, caught up, a change, one taken back): "Try it" waits until the
  -- hosting has that one online. Unchanged, nothing is waited for.
  if j.kind = 'sandbox' and coalesce(info ->> 'commit', '') ~ '^[0-9a-f]{7,40}$' then
    update public.sandboxes
       set tip_at = case when public.same_commit(tip, info ->> 'commit') then tip_at else now() end,
           tip = info ->> 'commit'
     where member_id = j.subject or member_id = (select sc.member_id from public.sandbox_changes sc where sc.id = j.change_id);
  end if;
  -- Whether the copy could take in the team's latest. Falling behind is said once to the team in General (the client's
  -- page says it too); catching up again clears it.
  if j.kind = 'sandbox' and info ? 'stale' then
    select s.* into sb from public.sandboxes s
     where s.member_id = coalesce(j.subject, (select sc.member_id from public.sandbox_changes sc where sc.id = j.change_id)) for update;
    if found and coalesce((info ->> 'stale')::boolean, false) and sb.behind_since is null then
      update public.sandboxes set behind_since = now() where member_id = sb.member_id;
      insert into public.messages (table_id, chat_id, member_id, body, kind, meta)
        select sb.table_id, ch2.id, (select tb.main_owner from public.tables tb where tb.id = sb.table_id),
               (select split_part(m.display_name, ' ', 1) from public.members m where m.id = sb.member_id)
                 || '''s copy no longer fits your latest work: some of your changes clash with theirs, so their copy stays on an older version. They have been told. It catches up by itself once the two fit again.',
               'github', jsonb_build_object('event', 'copy_behind')
          from public.chats ch2 where ch2.table_id = sb.table_id and ch2.is_general;
    elsif found and not coalesce((info ->> 'stale')::boolean, false) and sb.behind_since is not null then
      update public.sandboxes set behind_since = null where member_id = sb.member_id;
    end if;
  end if;
  if j.kind = 'sandbox' and j.change_id is null then
    update public.sandboxes set opened_at = now() where member_id = j.subject;
    update public.jobs set status = 'done', finished_at = now(), lease_until = null where id = j.id;
    return null;
  end if;
  -- One change taken back out of the copy. A connection from before this answers without saying (it only looked), and
  -- then nothing happened: the change can be taken back again later.
  if j.kind = 'sandbox' and j.brief = 'undo' then
    update public.sandbox_changes
       set undone = case when info ? 'undone' then case when (info ->> 'undone')::boolean then 'undone' else 'stuck' end else null end
     where id = j.change_id and undone = 'undoing';
    update public.jobs set status = 'done', finished_at = now(), lease_until = null where id = j.id;
    return null;
  end if;
  if j.kind = 'sandbox' then
    select * into ch from public.sandbox_changes where id = j.change_id for update;
    if coalesce((info ->> 'pass_on')::boolean, false) and ch.test then
      update public.sandbox_changes set status = 'nothing', finished_at = now(), summary = left(clean, 1200),
             detail = public.hide_secrets(left(coalesce(info ->> 'detail', ''), 4000)) where id = ch.id;
    elsif coalesce((info ->> 'pass_on')::boolean, false) then
      -- Not a change to try out: a question, or something only the team can do. It goes to the team as a request.
      req := public.pass_on_request(ch.member_id, ch.words, public.hide_secrets(left(coalesce(info ->> 'title', ''), 120)), null, false);
      update public.sandbox_changes
         set status = 'passed', request_id = req, finished_at = now(),
             detail = public.hide_secrets(left(coalesce(info ->> 'detail', ''), 4000)),
             summary = coalesce(nullif(btrim(left(clean, 1200)), ''), 'That one is for the team, so I passed it on. You will hear here what they decide.')
       where id = ch.id;
    elsif coalesce((info ->> 'changed')::boolean, false) then
      update public.sandbox_changes
         set status = 'ready', finished_at = now(), summary = left(clean, 1200),
             detail = public.hide_secrets(left(coalesce(info ->> 'detail', ''), 4000)),
             files = public.kept_list(info -> 'files', 80),
             commit = case when coalesce(info ->> 'commit', '') ~ '^[0-9a-f]{7,40}$' then info ->> 'commit' else null end,
             stale = coalesce((info ->> 'stale')::boolean, false)
       where id = ch.id;
    else
      update public.sandbox_changes
         set status = 'nothing', finished_at = now(),
             summary = coalesce(nullif(btrim(left(clean, 1200)), ''), 'Nothing was changed.'),
             detail = public.hide_secrets(left(coalesce(info ->> 'detail', ''), 4000))
       where id = ch.id;
    end if;
    update public.jobs
       set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage')
     where id = j.id;
    return null;
  end if;

  if j.kind = 'notes' then
    update public.jobs set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage') where id = j.id;
    update public.chats set noted_at = j.created_at where id = j.chat_id and (noted_at is null or noted_at < j.created_at);
    return null;
  end if;

  if j.kind = 'listen' then
    act := case when info ->> 'act' in ('reply', 'look', 'work') then info ->> 'act' else 'silent' end;
    update public.jobs
       set status = 'done', finished_at = now(), lease_until = null, usage = public.kept_usage(info -> 'usage'),
           outcome = jsonb_build_object('act', act)
     where id = j.id;
    select * into q from public.messages where id = j.question_id;
    if act = 'reply' and btrim(clean) <> '' then
      insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta)
        values (j.table_id, j.chat_id, j.member_id, left(clean, 1500), true, 'answer',
                jsonb_build_object('job', j.id, 'model', public.kept_line(info ->> 'model', 80), 'sources', '[]'::jsonb, 'part', 'reply'))
        returning id into msg;
      update public.jobs set result_message_id = msg where id = j.id;
    end if;
    -- An early run that is not needed after all is stopped; one already under way as the look is kept.
    if act <> 'look' then
      update public.jobs set status = 'skipped', lease_until = null, error = 'not needed'
       where question_id = j.question_id and kind in ('look', 'view') and early and status in ('queued', 'running', 'waiting');
    end if;
    if act = 'look' and exists (select 1 from public.jobs e where e.question_id = j.question_id and e.kind = 'look' and e.early and e.status in ('queued', 'running', 'waiting', 'done')) then
      null;
    elsif act = 'look' then
      -- A look is done by the Claude of whoever asked, when it is on: it is the one that knows what they know. Else by
      -- the table's seat. The other AIs that are on give their views first.
      perform public.start_look(j.table_id, j.chat_id, j.question_id,
        coalesce((select cn.member_id from public.connections cn
                   where cn.member_id = q.member_id and cn.revoked_at is null and cn.last_seen > now() - interval '60 seconds' limit 1), j.member_id),
        false);
    elsif act = 'work' and q.id is not null then
      -- A follow-up goes on with the task it belongs to; anything else is a new task with its own branch.
      select t2.id into tk from public.tasks t2 where t2.table_id = j.table_id and t2.id::text = coalesce(info ->> 'task', '');
      perform public.start_round(j.table_id, j.chat_id, q.id, q.member_id, tk, public.hide_secrets(left(coalesce(info ->> 'title', ''), 80)));
    end if;
    return msg;
  end if;

  if btrim(clean) = '' then
    raise exception 'an answer cannot be empty';
  end if;
  select display_name into who from public.members where id = j.member_id;
  kind_out := case when j.kind in ('view', 'work', 'review', 'plan') then 'view' when j.kind = 'intro' then 'intro' else 'answer' end;
  meta := jsonb_build_object(
    'job', j.id, 'round', j.round, 'read', public.kept_line(info ->> 'read', 300), 'model', public.kept_line(info ->> 'model', 80),
    'sources', public.kept_list(info -> 'sources', 40),
    'how', public.hide_secrets(left(coalesce(info ->> 'how', ''), 4000)),
    'confidence', public.kept_line(info ->> 'confidence', 40),
    'part', j.kind, 'stage', j.stage, 'task', j.task_id, 'ok', info -> 'ok', 'changed', info -> 'changed',
    'hidden', clean <> left(coalesce(answer, ''), 8000));
  if j.kind = 'combine' or (j.kind = 'look' and j.round is not null) then
    meta := meta || jsonb_build_object('parts', (
      select coalesce(jsonb_agg(distinct v.member_id), '[]'::jsonb) from public.jobs v
       where v.round = j.round and v.kind in ('view', 'work', 'review') and v.status = 'done' and v.member_id <> j.member_id));
  end if;

  -- The plan: who does which part. A part goes to a person's Claude only when that Claude is on right now; anything
  -- handed to someone who is not there stays with the one who planned.
  if j.kind = 'plan' then
    mine := coalesce(info ->> 'mine', '');
    for p in select * from jsonb_array_elements(case when jsonb_typeof(info -> 'handoffs') = 'array' then info -> 'handoffs' else '[]'::jsonb end) loop
      continue when btrim(coalesce(p ->> 'what', '')) = '';
      -- A full name exactly; else a first name, only when exactly one person here has it.
      select mem.id into target
        from public.members mem join public.connections cn on cn.member_id = mem.id
       where mem.table_id = j.table_id and mem.role in ('owner', 'developer') and mem.id <> j.member_id and mem.removed_at is null and public.member_sees_chat(j.chat_id, mem.id)
         and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds'
         and lower(btrim(mem.display_name)) = lower(btrim(p ->> 'to'))
       limit 1;
      if target is null then
        select (array_agg(distinct mem.id))[1], count(distinct mem.id) into target, matches
          from public.members mem join public.connections cn on cn.member_id = mem.id
         where mem.table_id = j.table_id and mem.role in ('owner', 'developer') and mem.id <> j.member_id and mem.removed_at is null and public.member_sees_chat(j.chat_id, mem.id)
           and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds'
           and split_part(lower(btrim(mem.display_name)), ' ', 1) = lower(btrim(p ->> 'to'));
        if matches <> 1 then
          target := null;
        end if;
      end if;
      if target is null then
        mine := left(btrim(mine || E'\n' || left(p ->> 'what', 4000)), 12000);
      elsif exists (select 1 from jsonb_array_elements(parts) e where e ->> 'member' = target::text) then
        parts := (select jsonb_agg(case when e ->> 'member' = target::text
                    then jsonb_set(e, '{brief}', to_jsonb(left((e ->> 'brief') || E'\n' || public.hide_secrets(left(p ->> 'what', 4000)), 8000))) else e end) from jsonb_array_elements(parts) e);
      else
        parts := parts || jsonb_build_object('member', target, 'brief', public.hide_secrets(left(p ->> 'what', 4000)));
      end if;
    end loop;
    if jsonb_array_length(parts) > 0 and nullif(btrim(mine), '') is not null then
      parts := jsonb_build_object('member', j.member_id, 'brief', public.hide_secrets(left(btrim(mine), 4000))) || parts;
    end if;
  end if;

  insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta)
    values (j.table_id, j.chat_id, j.member_id, clean, true, kind_out, meta)
    returning id into msg;

  if j.kind = 'intro' then
    insert into public.notes (table_id, member_id, kind, title, body)
      values (j.table_id, j.member_id, 'intro', who || '''s Claude', left(clean, 4000))
      on conflict (table_id, member_id) where kind = 'intro'
      do update set body = excluded.body, updated_at = now();
    if coalesce(btrim(info ->> 'summary'), '') <> '' then
      insert into public.notes (table_id, member_id, kind, title, body)
        values (j.table_id, j.member_id, 'summary', 'The project', public.hide_secrets(left(info ->> 'summary', 4000)))
        on conflict (table_id) where kind = 'summary' do nothing;
    end if;
  end if;

  update public.jobs
     set status = 'done', result_message_id = msg, finished_at = now(), lease_until = null,
         usage = public.kept_usage(info -> 'usage'),
         outcome = jsonb_build_object('changed', coalesce((info ->> 'changed')::boolean, false), 'ok', coalesce((info ->> 'ok')::boolean, true), 'parts', parts)
   where id = j.id;
  if j.round is not null and j.kind = 'combine' then
    update public.jobs set status = 'skipped', lease_until = null, error = 'the answer was already given'
     where round = j.round and id <> j.id and status in ('queued', 'running', 'waiting');
  end if;
  if j.task_id is not null and j.kind in ('answer', 'combine') then
    update public.tasks set status = 'done', finished_at = now(), result = public.hide_secrets(left(info ->> 'read', 200))
     where id = j.task_id and status = 'working'
       and not exists (select 1 from public.jobs o where o.task_id = j.task_id and o.id <> j.id and o.status in ('queued', 'running', 'waiting'));
    -- Finished work is kept into the project by itself where the table says so.
    if found and public.keeps_work(j.table_id) then
      perform public.queue_keep(j.task_id, null);
    end if;
  end if;
  if j.round is not null then
    perform public.release_rounds();
    perform public.advance_round(j.round);
  end if;
  perform public.log_activity(j.table_id, j.member_id, 'ai.' || j.kind, msg, jsonb_build_object('job', j.id));
  return msg;
end;
$_$;

create or replace function public.runner_fail(token text, job uuid, reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  rnd uuid;
begin
  select round into rnd from public.jobs where id = job;
  if rnd is not null then
    perform pg_advisory_xact_lock(hashtext(rnd::text));
  end if;
  select * into j from public.jobs where id = job for update;
  if not found or j.member_id <> c.member_id or j.status <> 'running' then
    raise exception 'this job is not yours';
  end if;
  if j.kind = 'client' then
    perform public.give_up_client_job(j.id, reason);
    return;
  end if;
  if j.kind = 'keep' then
    update public.jobs set status = 'failed', error = public.hide_secrets(left(coalesce(reason, ''), 500)), lease_until = null where id = j.id;
    update public.tasks set kept = 'failed', kept_note = public.hide_secrets(left(coalesce(reason, 'it could not be kept'), 300)) where id = j.task_id;
    return;
  end if;
  update public.jobs
     set status = case when j.attempts >= 3 or j.kind = 'listen' then 'failed'::public.job_status else 'queued'::public.job_status end,
         error = public.hide_secrets(left(coalesce(reason, ''), 500)), lease_until = null,
         created_at = case when j.attempts >= 3 or j.kind = 'listen' then created_at else now() end
   where id = j.id;
  if j.round is not null then
    perform public.advance_round(j.round);
  end if;
end;
$$;

-- Room on the computer, reported so its AI window can show it.
create or replace function public.runner_report(token text, limits jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  c public.connections := public.connection_for(token);
begin
  if runner_report.limits is null or jsonb_typeof(runner_report.limits) <> 'object' or octet_length(runner_report.limits::text) > 4000 then
    raise exception 'limits must be a small object';
  end if;
  update public.connections
     set limits = jsonb_build_object(
           'ai', coalesce(runner_report.limits ->> 'ai', c.limits ->> 'ai'),
           'plan', coalesce(left(runner_report.limits ->> 'plan', 40), c.limits ->> 'plan'),
           'model', coalesce(left(runner_report.limits ->> 'model', 60), c.limits ->> 'model'),
           'status', coalesce(runner_report.limits ->> 'status', c.limits ->> 'status'),
           -- The version of the connection itself, so its window shows it and an update can be seen to have taken.
           'version', case when runner_report.limits ->> 'version' ~ '^\d+\.\d+\.\d+$' then runner_report.limits ->> 'version' else c.limits ->> 'version' end,
           -- Whether longtable:// on that computer starts the connection, so the Reconnect window can start it.
           'wake', case when jsonb_typeof(runner_report.limits -> 'wake') = 'boolean' then runner_report.limits -> 'wake' else coalesce(c.limits -> 'wake', 'false'::jsonb) end,
           -- Which common tools its Claude finds on that computer: known names only.
           'tools', case when jsonb_typeof(runner_report.limits -> 'tools') = 'array' then coalesce((
               select jsonb_agg(distinct t) from jsonb_array_elements_text(runner_report.limits -> 'tools') t
                where t in ('git', 'node', 'npm', 'docker', 'python')), '[]'::jsonb)
             else c.limits -> 'tools' end,
           -- What it reads: the repository's address (only a plain one, never with a sign-in in it), the last part of
           -- its person's own folder, and whether the table's repository is one that computer knows.
           'reads', case when jsonb_typeof(runner_report.limits -> 'reads') = 'object' then jsonb_build_object(
               'repo', case when runner_report.limits -> 'reads' ->> 'repo' ~ '^(https://[A-Za-z0-9.-]+/[A-Za-z0-9/._~+-]{1,200}|git@[A-Za-z0-9.-]+:[A-Za-z0-9/._~+-]{1,200}|ssh://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9/._~+-]{1,200})$'
                 then runner_report.limits -> 'reads' ->> 'repo' end,
               'folder', case when runner_report.limits -> 'reads' ->> 'folder' ~ '^[^/\\]{1,80}$'
                 then public.hide_secrets(runner_report.limits -> 'reads' ->> 'folder') end,
               'known', coalesce(runner_report.limits -> 'reads' ->> 'known', 'true') <> 'false')
             else c.limits -> 'reads' end,
           -- How much room Longtable takes on that computer, in whole megabytes, and the most it keeps itself to.
           'storage', case when jsonb_typeof(runner_report.limits -> 'storage') = 'object'
                           and (runner_report.limits -> 'storage' ->> 'used') ~ '^[0-9]{1,9}$' and (runner_report.limits -> 'storage' ->> 'budget') ~ '^[0-9]{1,9}$'
             then jsonb_build_object('used', (runner_report.limits -> 'storage' ->> 'used')::bigint, 'budget', (runner_report.limits -> 'storage' ->> 'budget')::bigint)
             else c.limits -> 'storage' end,
           -- Whether fast mode can serve this AI, as its Claude Code said, and why not.
           'fast', case when runner_report.limits ->> 'fast' in ('off', 'on', 'cooldown') then runner_report.limits ->> 'fast' else c.limits ->> 'fast' end,
           'fast_why', case when runner_report.limits ? 'fast' then left(nullif(regexp_replace(coalesce(runner_report.limits ->> 'fast_why', ''), '[^a-z_]', '', 'g'), ''), 40) else c.limits ->> 'fast_why' end,
           'models', case when jsonb_typeof(runner_report.limits -> 'models') = 'array' then coalesce((
             select jsonb_agg(left(v, 40)) from (
               select v from jsonb_array_elements_text(runner_report.limits -> 'models') v limit 12) picked), '[]'::jsonb)
             else coalesce(c.limits -> 'models', '[]'::jsonb) end,
           'windows', case when jsonb_typeof(runner_report.limits -> 'windows') = 'array' then coalesce((
             select jsonb_agg(jsonb_build_object(
                      'name', left(w ->> 'name', 20),
                      'used', least(greatest(coalesce((w ->> 'used')::numeric, 0), 0), 100),
                      'resets', w ->> 'resets'))
               from jsonb_array_elements(runner_report.limits -> 'windows') w
              where jsonb_typeof(w) = 'object'), '[]'::jsonb)
             else coalesce(c.limits -> 'windows', '[]'::jsonb) end),
         limits_at = now()
   where id = c.id;
end;
$_$;

-- The release that knows how to keep work.
update public.connect_release set version = '0.1.74';
