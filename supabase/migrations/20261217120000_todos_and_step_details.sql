-- A to-do list on long tasks, and steps that open (17 Dec 2026, checklist 7 to 9). Claude Code keeps its own list as it
-- works (its TodoWrite tool): the connection hands it over as it changes, kept on the job and shown ticking off, as in
-- Claude Code. Each step can carry what it showed: a command's output or a search's results (`output`), or the lines an
-- edit changed (`diff`). Keys hidden, everything cut to size; only the newest 30 steps keep their details.

alter table public.jobs add column if not exists todos jsonb not null default '[]'::jsonb;

create or replace function public.runner_todos(token text, job uuid, todos jsonb) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  clean jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'content', left(public.hide_secrets(coalesce(t ->> 'content', '')), 200),
           'status', case when t ->> 'status' in ('pending', 'in_progress', 'completed') then t ->> 'status' else 'pending' end,
           'active', left(public.hide_secrets(coalesce(nullif(t ->> 'activeForm', ''), t ->> 'content', '')), 200))), '[]'::jsonb)
    into clean
    from (select t from jsonb_array_elements(case when jsonb_typeof(todos) = 'array' then todos else '[]'::jsonb end) t
           where jsonb_typeof(t) = 'object' and coalesce(t ->> 'content', '') <> '' limit 30) picked;
  update public.jobs set todos = clean where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;
revoke all on function public.runner_todos(text, uuid, jsonb) from public;
grant execute on function public.runner_todos(text, uuid, jsonb) to anon;

-- What a step showed, cleaned: an output (text) or a diff (the file and its lines, each marked - or +).
create or replace function public.step_detail(detail jsonb) returns jsonb
    language sql stable
    set search_path to ''
    as $$
  select case
    when detail ->> 'kind' = 'output' and coalesce(detail ->> 'text', '') <> '' then
      jsonb_build_object('kind', 'output', 'text', left(public.hide_secrets(left(detail ->> 'text', 4000)), 1500))
    when detail ->> 'kind' = 'diff' and jsonb_typeof(detail -> 'lines') = 'array' then
      jsonb_build_object('kind', 'diff', 'file', left(public.hide_secrets(coalesce(detail ->> 'file', '')), 160),
        'lines', coalesce((select jsonb_agg(jsonb_build_object('t', case when l ->> 't' in ('-', ' ') then l ->> 't' else '+' end, 's', left(public.hide_secrets(coalesce(l ->> 's', '')), 240)))
                             from (select l from jsonb_array_elements(detail -> 'lines') l where jsonb_typeof(l) = 'object' limit 80) x), '[]'::jsonb),
        'more', case when (detail ->> 'more') ~ '^[0-9]{1,6}$' then (detail ->> 'more')::int else 0 end)
    end;
$$;

-- A finished step, with what it showed: joined to the same step the heartbeat already listed, or added when that one
-- was missed (a heartbeat carries only the newest of several quick steps).
create or replace function public.runner_step(token text, job uuid, note text, detail jsonb default null) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  clean text := nullif(left(public.hide_secrets(coalesce(note, '')), 120), '');
  d jsonb := case when detail is null then null else public.step_detail(detail) end;
  s jsonb;
  n int;
  hit int := null;
begin
  if clean is null or left(clean, 1) = '"' then return false; end if;
  select steps into s from public.jobs where id = job and member_id = c.member_id and status = 'running' for update;
  if not found then return false; end if;
  n := jsonb_array_length(s);
  for i in reverse n - 1 .. greatest(0, n - 6) loop
    if s -> i ->> 'text' = clean and not (s -> i ? 'detail') then hit := i; exit; end if;
  end loop;
  if hit is not null then
    if d is not null then s := jsonb_set(s, array[hit::text], (s -> hit) || jsonb_build_object('detail', d)); end if;
  elsif n < 80 then
    s := s || jsonb_build_array(jsonb_build_object('at', now(), 'text', clean) || case when d is null then '{}'::jsonb else jsonb_build_object('detail', d) end);
  end if;
  -- Only the newest 30 steps keep what they showed, so a long run's job stays small.
  n := jsonb_array_length(s);
  if n > 30 then
    for i in 0 .. n - 31 loop
      if s -> i ? 'detail' then s := jsonb_set(s, array[i::text], (s -> i) - 'detail'); end if;
    end loop;
  end if;
  update public.jobs set steps = s where id = job;
  return true;
end;
$$;
revoke all on function public.runner_step(text, uuid, text, jsonb) from public;
grant execute on function public.runner_step(text, uuid, text, jsonb) to anon;

-- The answer as it is being written (checklist 10): the connection hands over the words so far, at most every 600 ms,
-- and the room shows the answer forming, as Claude's own do. Kept only while the job runs; keys hidden.
alter table public.jobs add column if not exists draft text;

create or replace function public.runner_draft(token text, job uuid, words text) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
begin
  update public.jobs set draft = left(public.hide_secrets(left(coalesce(words, ''), 24000)), 20000)
   where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;
revoke all on function public.runner_draft(text, uuid, text) from public;
grant execute on function public.runner_draft(text, uuid, text) to anon;

-- Plan approval (checklist 12), as Claude Code's: an answer written in plan mode is marked as a plan, and its asker gets
-- "Approve and start". Approving puts their AI back in the mode it was in before plan mode (Auto when unknown) and says
-- "Go ahead with the plan." in the chat as them, outright, so their own Claude carries on in the same chat session and
-- does it.
alter table public.jobs add column if not exists planned boolean not null default false;
alter table public.connections add column if not exists mode_before_plan text;
revoke select (mode_before_plan) on public.connections from authenticated;

create or replace function public.runner_planned(token text, job uuid) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
begin
  update public.jobs set planned = true where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;
revoke all on function public.runner_planned(text, uuid) from public;
grant execute on function public.runner_planned(text, uuid) to anon;

create or replace function public.mark_plan_answer() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.by_ai and new.kind = 'answer' and (new.meta ->> 'job') ~ '^[0-9a-f-]{36}$'
     and exists (select 1 from public.jobs j where j.id = (new.meta ->> 'job')::uuid and j.planned) then
    new.meta := coalesce(new.meta, '{}'::jsonb) || jsonb_build_object('plan', true);
  end if;
  return new;
end;
$$;
drop trigger if exists messages_mark_plan on public.messages;
create trigger messages_mark_plan before insert on public.messages for each row execute function public.mark_plan_answer();

-- Remember the mode before plan mode, so approving a plan goes back to it.
create or replace function public.set_ai_mode(conn uuid, mode text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections;
begin
  select * into c from public.connections where id = conn and revoked_at is null;
  if not found or c.member_id is distinct from public.my_member_id(c.table_id) then
    raise exception 'only its own person sets how their AI asks';
  end if;
  if set_ai_mode.mode not in ('manual', 'acceptEdits', 'auto', 'plan', 'bypass') then
    raise exception 'mode is manual, acceptEdits, auto, plan or bypass';
  end if;
  update public.connections
     set mode = set_ai_mode.mode,
         mode_before_plan = case when set_ai_mode.mode = 'plan' and c.mode <> 'plan' then c.mode else mode_before_plan end
   where id = conn;
end;
$$;

create or replace function public.approve_plan(m uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  a public.messages;
  asker uuid;
  me uuid;
begin
  select * into a from public.messages where id = m;
  if not found or not a.by_ai or a.kind <> 'answer' or coalesce((a.meta ->> 'plan')::boolean, false) is false or not public.can_see_chat(a.chat_id) then
    raise exception 'that is not a plan';
  end if;
  me := public.my_member_id(a.table_id);
  select q.member_id into asker from public.jobs j join public.messages q on q.id = j.question_id where j.id = (a.meta ->> 'job')::uuid;
  if me is null or asker is distinct from me then
    raise exception 'only the one who asked approves their plan';
  end if;
  update public.connections set mode = coalesce(nullif(mode_before_plan, 'plan'), 'auto')
   where member_id = me and revoked_at is null and kind = 'claude' and mode = 'plan';
  return public.ask_table(a.chat_id, 'Go ahead with the plan.');
end;
$$;
revoke all on function public.approve_plan(uuid) from public, anon;
grant execute on function public.approve_plan(uuid) to authenticated;
