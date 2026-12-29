-- What an AI is doing, shown as Claude Code shows it: each tool call from the moment it starts (a command as it was run,
-- how long it has been going), then what it showed and whether it failed, in place among what the AI said. Before, a step
-- was only its name, and the last one stayed up as if it were still running while the AI had moved on to thinking.

-- A command or what it printed, as the team may see it: keys, sign-ins in addresses and values given to names like
-- DB_PASSWORD or --token hidden, its lines kept.
create function public.kept_shell(v text, n integer) returns text
language sql stable set search_path = '' as $$
  select public.hide_secrets(left(
    regexp_replace(regexp_replace(regexp_replace(coalesce(v, ''),
      '://[^/[:space:]:@]*:[^/[:space:]@]+@', '://[hidden]@', 'g'),
      '([A-Z0-9_]*(?:PASSWORD|PASSWD|PASS|PWD|SECRET|TOKEN|KEY|CREDENTIALS)[A-Z0-9_]*=)("[^"]*"|''[^'']*''|[^[:space:];&|"'']+)', '\1[hidden]', 'g'),
      '(--(?:password|passwd|token|secret|api-key|auth)[= ])("[^"]*"|''[^'']*''|[^[:space:]]+)', '\1[hidden]', 'gi'), n));
$$;
revoke all on function public.kept_shell(text, integer) from public, anon, authenticated;

create or replace function public.step_detail(detail jsonb) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $_$
  select case
    when detail ->> 'kind' = 'output' and coalesce(detail ->> 'text', '') <> '' then
      jsonb_build_object('kind', 'output', 'text', left(public.kept_shell(detail ->> 'text', 4000), 1500))
    when detail ->> 'kind' = 'diff' and jsonb_typeof(detail -> 'lines') = 'array' then
      jsonb_build_object('kind', 'diff', 'file', left(public.hide_secrets(coalesce(detail ->> 'file', '')), 160),
        'lines', coalesce((select jsonb_agg(jsonb_build_object('t', case when l ->> 't' in ('-', ' ') then l ->> 't' else '+' end, 's', left(public.kept_shell(l ->> 's', 1000), 240)))
                             from (select l from jsonb_array_elements(detail -> 'lines') l where jsonb_typeof(l) = 'object' limit 80) x), '[]'::jsonb),
        'more', case when (detail ->> 'more') ~ '^[0-9]{1,6}$' then (detail ->> 'more')::int else 0 end)
    end;
$_$;

-- One tool call: told when it starts and again when it ends, by its own id. `step`: text, kind, cmd, state, detail.
create function public.runner_tool(token text, job uuid, call text, step jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  c public.connections := public.connection_for(token);
  st text := case when step ->> 'state' in ('running', 'done', 'failed', 'background') then step ->> 'state' else 'done' end;
  k text := case when step ->> 'kind' in ('cmd', 'read', 'edit', 'search', 'web', 'ask', 'helper') then step ->> 'kind' else 'other' end;
  name text := nullif(left(public.kept_shell(regexp_replace(coalesce(step ->> 'text', ''), '\s+', ' ', 'g'), 400), 120), '');
  cmd text := nullif(left(public.kept_shell(step ->> 'cmd', 4000), 1500), '');
  d jsonb := case when jsonb_typeof(step -> 'detail') = 'object' then public.step_detail(step -> 'detail') end;
  s jsonb;
  one jsonb;
  hit int;
begin
  if coalesce(call, '') !~ '^[A-Za-z0-9_-]{4,80}$' then return false; end if;
  select steps into s from public.jobs where id = job and member_id = c.member_id and status = 'running' for update;
  if not found then return false; end if;
  select n - 1 into hit from jsonb_array_elements(s) with ordinality e(v, n) where v ->> 'id' = call;
  -- A heartbeat may have listed this same step a moment earlier: it becomes this one.
  if hit is null and s -> -1 ->> 'text' = name and not (s -> -1 ? 'id') then hit := jsonb_array_length(s) - 1; end if;
  if hit is null and name is null then return false; end if;
  one := case when hit is null then jsonb_build_object('at', now(), 'text', name) else s -> hit end
    || jsonb_build_object('id', call, 'state', st)
    || case when step ? 'kind' then jsonb_build_object('kind', k) else '{}'::jsonb end
    || case when cmd is null then '{}'::jsonb else jsonb_build_object('cmd', cmd) end
    || case when d is null then '{}'::jsonb else jsonb_build_object('detail', d) end
    || case when d ->> 'kind' = 'diff' then jsonb_build_object('plus', (select count(*) from jsonb_array_elements(d -> 'lines') l where l ->> 't' = '+'), 'minus', (select count(*) from jsonb_array_elements(d -> 'lines') l where l ->> 't' = '-')) else '{}'::jsonb end
    || case when st = 'running' then '{}'::jsonb else jsonb_build_object('end', now()) end;
  s := case when hit is null then s || jsonb_build_array(one) else jsonb_set(s, array[hit::text], one) end;
  -- The newest 200 steps, and the newest 60 with what they ran and showed.
  select coalesce(jsonb_agg(case when total - n >= 60 then v - 'detail' - 'cmd' else v end order by n), '[]'::jsonb) into s
    from (select v, n, count(*) over () as total from jsonb_array_elements(s) with ordinality e(v, n)) x where total - n < 200;
  update public.jobs set steps = s where id = job;
  return true;
end;
$$;
revoke all on function public.runner_tool(text, uuid, text, jsonb) from public;
grant execute on function public.runner_tool(text, uuid, text, jsonb) to anon;

create or replace function public.runner_beat(token text, job uuid, note text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  c public.connections := public.connection_for(token);
  clean text := nullif(left(public.hide_secrets(coalesce(note, '')), 120), '');
begin
  update public.jobs
     set lease_until = now() + interval '3 minutes', progress = clean,
         steps = case when clean is null or left(clean, 1) = '"' or jsonb_array_length(steps) >= 80
                        -- A connection that reports each tool call itself (runner_tool) needs no steps made from its heartbeats.
                        or exists (select 1 from jsonb_array_elements(steps) s where s ? 'id')
                        or steps -> -1 ->> 'text' is not distinct from clean then steps
                      else steps || jsonb_build_array(jsonb_build_object('at', now(), 'text', clean)) end
   where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;

create or replace function public.runner_said(token text, job uuid, words text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
                          order by e.n desc limit 60) x)
   where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;

create or replace function public.broadcast_job_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  now_ public.jobs := new;
  was public.jobs;
begin
  -- What a finished step showed is read when someone opens it, never sent to everyone with every change.
  now_.steps := (select coalesce(jsonb_agg(case when s ->> 'state' = 'running' or not (s ? 'detail' or s ? 'cmd') then s
                                               else (s - 'detail' - 'cmd') || '{"opens": true}'::jsonb end order by n), '[]'::jsonb)
                   from jsonb_array_elements(new.steps) with ordinality e(s, n));
  if tg_op = 'UPDATE' then was := old; was.steps := '[]'::jsonb; was.said := '[]'::jsonb; end if;
  if new.kind = 'client' and new.subject is not null and new.subject <> new.member_id then
    -- Answered by the team's assistant: the client hears it on their own channel, and only which job and its state.
    perform realtime.send(jsonb_build_object('table', 'jobs', 'record', jsonb_build_object('id', new.id, 'kind', new.kind, 'status', new.status, 'member_id', new.subject, 'created_at', new.created_at, 'stage', coalesce(new.stage, 0))),
      tg_op, 'client:' || new.table_id::text || ':' || new.subject::text, true);
  elsif new.kind = 'client' then
    perform realtime.broadcast_changes('client:' || new.table_id::text || ':' || new.member_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, new, null);
  else
    perform realtime.broadcast_changes(public.chat_topic(new.table_id, new.chat_id), tg_op, tg_op, tg_table_name, tg_table_schema, now_, was);
  end if;
  return null;
end;
$$;

update public.connect_release set version = '0.1.107';
