-- Rewinding a chat (16 Dec 2026, his list of what Claude Code has and Longtable lacks, item 15), and an answer whose
-- AI thought has something to open.
--
-- Rewind: a person takes a chat back to before one of their own messages, as Claude Code's rewind does. Everything from
-- that message on goes (their messages, and the AIs' answers and work notes), what the AIs were still doing on it is
-- stopped, and the words come back to their box. Only while nobody else has written since: a shared chat never loses
-- another person's words. Their AI's session in that chat forgets it too (the connection starts a fresh one).
-- Files the work changed stay as they are (a branch, or their folder): rewinding takes back the conversation.

alter table public.chats add column if not exists rewound_at timestamptz;

create or replace function public.rewind_chat(m uuid) returns jsonb
  language plpgsql security definer set search_path to ''
as $$
declare
  msg public.messages;
  gone int;
begin
  select * into msg from public.messages where id = m for update;
  if msg.id is null or not public.can_see_chat(msg.chat_id) or msg.member_id is distinct from public.my_member_id(msg.table_id) then
    raise exception 'not yours to rewind';
  end if;
  if msg.by_ai or msg.kind <> 'chat' then raise exception 'not yours to rewind'; end if;
  perform 1 from public.chats where id = msg.chat_id for update;
  if exists (select 1 from public.messages o
              where o.chat_id = msg.chat_id and o.created_at >= msg.created_at and o.id <> msg.id
                and not o.by_ai and o.member_id is distinct from msg.member_id) then
    return jsonb_build_object('status', 'others');
  end if;
  update public.jobs set status = 'skipped', error = 'the chat was rewound', lease_until = null
   where chat_id = msg.chat_id and created_at >= msg.created_at and status in ('queued', 'waiting', 'running');
  delete from public.messages where chat_id = msg.chat_id and created_at >= msg.created_at;
  get diagnostics gone = row_count;
  update public.chats set rewound_at = now() where id = msg.chat_id;
  perform public.log_activity(msg.table_id, msg.member_id, 'chat.rewound', msg.chat_id,
    jsonb_build_object('name', (select name from public.chats where id = msg.chat_id), 'gone', gone));
  return jsonb_build_object('status', 'rewound', 'gone', gone);
end;
$$;
revoke all on function public.rewind_chat(uuid) from public, anon;
grant execute on function public.rewind_chat(uuid) to authenticated;

-- An answer whose AI's thinking was kept says so (only that it thought, never what), so its steps open to it.
create or replace function public.mark_thought() returns trigger
  language plpgsql security definer set search_path to ''
as $$
begin
  if new.by_ai and new.meta ? 'job' and exists (select 1 from public.job_thinking t where t.job_id = (new.meta ->> 'job')::uuid) then
    new.meta := new.meta || jsonb_build_object('thought', true);
  end if;
  return new;
exception when invalid_text_representation then return new;
end;
$$;
revoke all on function public.mark_thought() from public, anon, authenticated;
drop trigger if exists messages_mark_thought on public.messages;
create trigger messages_mark_thought before insert on public.messages for each row execute function public.mark_thought();

-- runner_claim, from its live definition, with when the chat was last rewound.
CREATE OR REPLACE FUNCTION public.runner_claim(token text, lane text DEFAULT NULL::text) RETURNS jsonb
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
    -- What people sent in this chat, however long ago (the newest thirty files and four videos or recordings, each made into pictures and words, a file
    -- sent again counted once), and what the
    -- AIs made in it over the last two hours. A link that ran out is renewed by the page of whoever writes in the chat.
    'attachments', (select coalesce(jsonb_agg(x order by x.created_at), '[]'::jsonb) from (
                      (select p.* from (
                         select distinct on (a.name, a.size) a.id, a.name, a.mime, a.size, a.kind, a.path, l.url, a.created_at, mem.display_name as "from"
                           from public.attachments a join public.attachment_links l on l.attachment_id = a.id
                           join public.messages am on am.id = a.message_id join public.members mem on mem.id = a.member_id
                          where am.chat_id = j.chat_id and am.created_at <= q.created_at and not am.by_ai and a.kind not in ('video', 'audio')
                          order by a.name, a.size, a.created_at desc) p
                        order by p.created_at desc limit 30)
                      union all
                      (select p.* from (
                         select distinct on (a.name, a.size) a.id, a.name, a.mime, a.size, a.kind, a.path, l.url, a.created_at, mem.display_name as "from"
                           from public.attachments a join public.attachment_links l on l.attachment_id = a.id
                           join public.messages am on am.id = a.message_id join public.members mem on mem.id = a.member_id
                          where am.chat_id = j.chat_id and am.created_at <= q.created_at and not am.by_ai and a.kind in ('video', 'audio')
                          order by a.name, a.size, a.created_at desc) p
                        order by p.created_at desc limit 4)
                      union all
                      (select a.id, a.name, a.mime, a.size, a.kind, a.path, l.url, a.created_at, mem.display_name as "from"
                         from public.attachments a join public.attachment_links l on l.attachment_id = a.id
                         join public.messages am on am.id = a.message_id join public.members mem on mem.id = a.member_id
                        where am.chat_id = j.chat_id and am.created_at <= q.created_at and am.by_ai
                          and am.created_at > q.created_at - interval '2 hours'
                        order by a.created_at desc limit 4)) x),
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
    -- When the chat was last taken back to an earlier message: a session that saw what came after it starts afresh.
    'rewound_at', (select ch.rewound_at from public.chats ch where ch.id = j.chat_id),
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
