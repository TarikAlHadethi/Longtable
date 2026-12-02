-- Seeing a person's own Claude at work, as in Claude Code: what it writes between steps is kept on its job as a
-- running list the room shows (jobs.said), and a question about how it is going, asked while it works, is answered at
-- once from that list. Built from the live runner_inbox; only the status reply at its end is added.
alter table public.jobs add column if not exists said jsonb not null default '[]'::jsonb;

-- What it wrote between steps, newest last: the last 30, each cut to 600 characters with keys hidden. Only the job's
-- own connection, only while it runs.
create or replace function public.runner_said(token text, job uuid, words text) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  clean text := btrim(left(public.hide_secrets(coalesce(words, '')), 600));
begin
  if clean = '' then
    return false;
  end if;
  update public.jobs
     set said = (select coalesce(jsonb_agg(x.v order by x.n), '[]'::jsonb)
                   from (select e.v, e.n from jsonb_array_elements(said || jsonb_build_array(jsonb_build_object('at', now(), 'text', clean))) with ordinality as e(v, n)
                          order by e.n desc limit 30) x)
   where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;
revoke all on function public.runner_said(text, uuid, text) from public;
grant execute on function public.runner_said(text, uuid, text) to anon, authenticated, service_role;

-- A short message asking how the work is going (status, progress, "what's going on", "done yet", "how long").
create or replace function public.asks_status(words text) returns boolean
    language sql immutable
    set search_path to ''
    as $$
  select length(btrim(coalesce(words, ''))) between 2 and 160
     -- Not an ask to change something that happens to name one ("add a progress bar").
     and words !~* '^\s*(please\s+)?(add|make|change|fix|remove|put|create|build|show|use|set|move|rename|delete|update|implement|write|give|let)\y'
     and words ~* ('\y(status|progress|eta)\y|what''?s (going on|happening|up)|whats (going on|happening|up)|how''?s it (going|looking)|hows it'
                   || '|how is it (going|looking)|where are (we|you|u)\y|are (you|u) (done|finished)|done yet|finished yet|how long|still (working|going|on it)|any (update|news)');
$$;

-- The table's reply to such a question while a run is under way: how long it has been at it and what it last said.
create or replace function public.say_status(j public.jobs, q public.messages) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  mins int := floor(extract(epoch from now() - coalesce(j.started_at, j.created_at)) / 60);
  took text;
  who text;
  last text := j.said -> -1 ->> 'text';
  now_doing text := case when j.progress is not null and left(j.progress, 1) <> '"' then j.progress end;
begin
  select display_name into who from public.members where id = j.member_id;
  took := case when mins < 1 then 'just started' when mins < 60 then mins || ' min in'
               else (mins / 60) || ' h ' || (mins % 60) || ' min in' end;
  insert into public.messages (table_id, chat_id, member_id, body, by_ai, kind, meta)
    values (j.table_id, j.chat_id, j.member_id,
            split_part(btrim(coalesce(who, '')), ' ', 1) || '''s Claude is still on it, ' || took || '.'
              || case when last is not null then ' Last it said: "' || left(last, 300) || '"'
                      when now_doing is not null then ' Right now it is ' || now_doing || '.' else '' end
              || ' It has your message and will answer it as part of this.',
            true, 'answer', jsonb_build_object('job', j.id, 'part', 'status', 'sources', '[]'::jsonb, 'answering', q.id));
end;
$$;
revoke all on function public.say_status(public.jobs, public.messages) from public, anon, authenticated;

create or replace function public.runner_inbox(token text, job uuid, open boolean DEFAULT true, seen uuid[] DEFAULT NULL::uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  q public.messages;
  got jsonb;
  back timestamptz;
begin
  select * into j from public.jobs where id = job and member_id = c.member_id for update;
  if not found then
    raise exception 'that job is not this connection''s';
  end if;
  if not coalesce(open, true) then
    update public.jobs set taking = false where id = job;
    update public.delivered_messages set confirmed = true where job_id = job and message_id = any(coalesce(seen, '{}'::uuid[]));
    select min(m.created_at) into back from public.messages m
      join public.delivered_messages d on d.message_id = m.id and d.job_id = job and not d.confirmed;
    delete from public.delivered_messages where job_id = job and not confirmed;
    if back is not null then
      insert into public.listens (chat_id, table_id, since, due_at) values (j.chat_id, j.table_id, back, now() + interval '4 seconds')
        on conflict (chat_id) do update set since = least(public.listens.since, excluded.since), due_at = least(public.listens.due_at, excluded.due_at);
    end if;
    return '[]'::jsonb;
  end if;
  select * into q from public.messages where id = j.question_id;
  -- Only a run of the person's own request, while it runs.
  if j.status <> 'running' or q.id is null or q.member_id <> c.member_id then
    return '[]'::jsonb;
  end if;
  if not j.taking then
    -- A new attempt at this job (its connection restarted): what an earlier attempt was handed but never read is
    -- handed over again.
    delete from public.delivered_messages where job_id = job and not confirmed;
    update public.jobs set taking = true where id = job;
  end if;
  with fresh as (
    select m.id, m.body, m.created_at, m.meta -> 'pasted' as pasted from public.messages m
     where m.chat_id = j.chat_id and m.member_id = c.member_id and m.kind = 'chat' and not m.by_ai and not m.no_ai
       and m.created_at > q.created_at and m.id <> q.id
       -- Not one that is a request of its own (asked outright, or already heard), not a command, not one with files:
       -- those go to the table as usual.
       and not exists (select 1 from public.jobs jj where jj.question_id = m.id)
       and m.body !~ '^\s*/[A-Za-z]'
       and not exists (select 1 from public.attachments a where a.message_id = m.id)
       and not exists (select 1 from public.delivered_messages d where d.message_id = m.id)
     order by m.created_at limit 20
  ), kept as (
    insert into public.delivered_messages (message_id, job_id) select id, job from fresh on conflict do nothing returning message_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'at', f.created_at, 'pasted', f.pasted) order by f.created_at), '[]'::jsonb)
    into got from fresh f where f.id in (select message_id from kept);
  -- "How's it going?" while it works is answered at once by the table, from what the run has said so far; the run
  -- still gets the message and answers it in its own time.
  select m.* into q from jsonb_array_elements(got) e join public.messages m on m.id = (e ->> 'id')::uuid
   where public.asks_status(m.body) order by m.created_at desc limit 1;
  if found then
    perform public.say_status(j, q);
  end if;
  return got;
end;
$$;

