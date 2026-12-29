-- Each AI works only for its own person. Before this, a question at the table also ran teammates' AIs (views, reviews,
-- parts of the work, the final answer), one seat heard everyone, and a client was answered on a team member's plan: one
-- person's account working for another, which the AI companies' terms do not allow. Now a run is refused unless the one
-- who asked is the one whose AI it is.

-- Whose request a run is. Null when it is nobody's, or somebody else's in disguise (a client's words handed to a
-- team member's AI).
alter table public.jobs add column if not exists asked_by uuid references public.members (id) on delete cascade;
-- The client's request a change in their copy was built from, when someone on the team pressed it.
alter table public.sandbox_changes add column if not exists from_request uuid references public.requests (id) on delete set null;

create or replace function public.job_person(j public.jobs) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$
  select case
    when j.kind = 'client' then (select l.member_id from public.client_lines l where l.id = j.line_id and j.subject is null and l.who = 'client')
    when j.kind = 'intro' then j.member_id
    when j.question_id is not null then (select m.member_id from public.messages m where m.id = j.question_id and not m.by_ai)
    else j.asked_by
  end;
$$;
revoke all on function public.job_person(public.jobs) from public, anon, authenticated;

-- The one rule: an AI runs only for its own person. Refused out loud, whatever made the run. Keeping finished work is
-- git alone and asks no AI anything, so it is not held to it.
create or replace function public.jobs_for_own_person() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.kind = 'keep' or new.status not in ('queued', 'running', 'waiting') then
    return new;
  end if;
  if new.asked_by is null and new.question_id is null and new.kind in ('sandbox', 'notes') then
    new.asked_by := public.my_member_id(new.table_id);
  end if;
  if public.job_person(new) is distinct from new.member_id then
    raise exception 'tripwire: an AI works only for its own person (%)', new.kind;
  end if;
  return new;
end;
$$;

-- Everything still open from before this that breaks the rule ends here.
update public.jobs j set status = 'skipped', lease_until = null, error = 'an AI works only for its own person now'
 where j.status in ('queued', 'running', 'waiting') and j.kind <> 'keep' and public.job_person(j) is distinct from j.member_id;
update public.jobs set status = 'skipped', lease_until = null, error = 'an AI works only for its own person now'
 where status in ('queued', 'running', 'waiting') and round is not null;
update public.tasks t set status = 'stopped', finished_at = now()
 where t.status = 'working' and not exists (select 1 from public.jobs j where j.task_id = t.id and j.status in ('queued', 'running', 'waiting'));
update public.client_lines set waiting = false where waiting;

drop trigger if exists copy_jobs_go_to_builder on public.jobs;
drop function if exists public.copy_jobs_go_to_builder();
drop trigger if exists jobs_the_own_person on public.jobs;
-- Named to run after jobs_stay_in_room (triggers fire in name order), so it checks what is really stored.
create trigger jobs_the_own_person before insert or update of member_id, status, kind, question_id, asked_by on public.jobs
  for each row execute function public.jobs_for_own_person();

-- No team member's AI answers a client any more: a client is answered by their own assistant, or by a person.
create or replace function public.client_desk_seat(t uuid) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$ select null::uuid; $$;
create or replace function public.client_look_seat(t uuid) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$ select null::uuid; $$;

-- A copy is changed by the Claude of whoever on the team pressed the button, and by nobody else's. Where one person's
-- computer builds the copies, only that person can.
create or replace function public.copy_seat(t uuid) returns uuid
    language sql stable security definer
    set search_path to ''
    as $$
  select cn.member_id
    from public.connections cn join public.members mem on mem.id = cn.member_id and mem.role in ('owner', 'developer') and mem.removed_at is null
   where cn.table_id = t and cn.member_id = public.my_member_id(t) and cn.revoked_at is null and cn.kind = 'claude'
     and cn.last_seen > now() - interval '60 seconds'
     and (public.copy_builder(t) is null or cn.member_id = public.copy_builder(t))
   limit 1;
$$;

CREATE OR REPLACE FUNCTION public.jobs_stay_in_room() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.chat_id is null or not public.chat_is_private(new.chat_id) or public.member_sees_chat(new.chat_id, new.member_id) then
    return new;
  end if;
  -- Never handed to someone else inside: an AI works only for its own person.
  return null;
end;
$$;

CREATE OR REPLACE FUNCTION public.start_look(t uuid, c uuid, q uuid, writer uuid, early_ boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from public.messages m where m.id = q and m.member_id = writer) then
    return;
  end if;
  insert into public.jobs (table_id, chat_id, member_id, question_id, kind, early) values (t, c, writer, q, 'look', early_);
end;
$$;

CREATE OR REPLACE FUNCTION public.start_round(t uuid, c uuid, q uuid, me uuid, task uuid DEFAULT NULL::uuid, title text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  name text;
begin
  -- Their own AI answers, on or not (it takes it when its computer is back); nobody else's does.
  if not exists (select 1 from public.connections cn join public.members m on m.id = cn.member_id and m.role in ('owner', 'developer')
                  where cn.member_id = me and cn.table_id = t and cn.revoked_at is null) or not public.member_sees_chat(c, me) then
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

  insert into public.jobs (table_id, chat_id, member_id, question_id, kind, task_id) values (t, c, me, q, 'answer', task);
  perform public.log_activity(t, me, 'table.asked', q, jsonb_build_object('answered_by', me, 'task', task));
  return jsonb_build_object('message_id', q, 'answered_by', me, 'task', task);
end;
$$;

CREATE OR REPLACE FUNCTION public.listen_now() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  l public.listens;
  who uuid;
  latest uuid;
  n integer := 0;
  skipped timestamptz;
begin
  update public.jobs set status = 'skipped', lease_until = null, error = 'nobody picked it up'
   where kind in ('listen', 'look')
     and ((status = 'queued' and created_at < now() - interval '45 seconds')
       or (status = 'running' and lease_until < now() - interval '1 minute'));
  for l in select * from public.listens where due_at <= now() for update skip locked loop
    if exists (select 1 from public.jobs j where j.chat_id = l.chat_id and j.status in ('queued', 'running', 'waiting')
                 and j.kind in ('listen', 'look')) then
      continue;
    end if;
    delete from public.listens where chat_id = l.chat_id;
    skipped := null;
    -- Each person who wrote is heard on their own: two people asking for two things at the same moment are two
    -- requests, and each goes to its own person's AI.
    for who in select distinct m.member_id from public.messages m
                where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai and m.created_at >= l.since and not public.message_taken(m.id) loop
      -- Their own AI is at work on their request in this chat and taking what they say into it, as at home: it gets
      -- these messages itself. They are heard again once that work ends, so nothing it did not get is lost.
      if exists (select 1 from public.jobs tj join public.messages tq on tq.id = tj.question_id
                  where tj.chat_id = l.chat_id and tj.taking and tj.status = 'running' and tj.lease_until > now() and tq.member_id = who) then
        skipped := least(coalesce(skipped, 'infinity'::timestamptz), (select min(m2.created_at) from public.messages m2
                    where m2.chat_id = l.chat_id and m2.member_id = who and m2.kind = 'chat' and not m2.by_ai and m2.created_at >= l.since));
        continue;
      end if;
      -- Every message is heard: the listener decides, and it stays quiet for people talking with each other. A word
      -- check here used to drop messages before any AI saw them ("yo im back, answer", "hello claudes", "nice so whats
      -- left"), one shape after another. In a chat whose AIs answer only when named, only a message that names one (or
      -- runs a command) is heard.
      if (select ch.answers from public.chats ch where ch.id = l.chat_id) = 'named' then
        continue when not exists (select 1 from public.messages m where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai
          and m.created_at >= l.since and m.member_id = who and not public.message_taken(m.id)
          and (public.has_command(m.body) or m.body ~* '@|\m(ai|ais|claude|claudes|chatgpt|gpt|gpts|codex|table|longtable)\M'));
      end if;
      select m.id into latest from public.messages m
       where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai and m.created_at >= l.since and not public.message_taken(m.id) and m.member_id = who
       order by m.created_at desc limit 1;
      -- A message that was asked outright already has the AIs on it.
      -- A message that was asked outright already has the AIs on it, and one already heard is not heard again (the chat's
      -- window can reach back over it while someone's own run takes their words).
      continue when latest is null or exists (select 1 from public.jobs j where j.question_id = latest);
      -- Heard by their own AI, when it is on. Nobody else's hears for them.
      continue when not public.member_sees_chat(l.chat_id, who) or not exists (
        select 1 from public.connections cn join public.members me on me.id = cn.member_id and me.role in ('owner', 'developer') and me.removed_at is null
         where cn.member_id = who and cn.revoked_at is null and cn.last_seen > now() - interval '60 seconds');
      insert into public.jobs (table_id, chat_id, member_id, question_id, kind) values (l.table_id, l.chat_id, who, latest, 'listen');
      n := n + 1;
      -- Plainly for the AI, and their own Claude is on: it starts now, beside the listener.
      if exists (select 1 from public.messages m join public.members me on me.id = m.member_id
                  where m.id = latest and me.role in ('owner', 'developer') and me.removed_at is null
                    and (public.has_command(m.body) or m.body ~* '\m(ai|ais|claude|claudes|chatgpt|gpt|gpts|codex|table|longtable)\M'
                      or (m.body ~ '\?' and not exists (
                            select 1 from public.members o
                             where o.table_id = l.table_id and o.id <> who and o.removed_at is null
                               and char_length(split_part(btrim(o.display_name), ' ', 1)) >= 2
                               and m.body ~* ('\m' || regexp_replace(split_part(btrim(o.display_name), ' ', 1), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '\M')))))
         and exists (select 1 from public.connections cn
                      where cn.member_id = who and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds')
         and public.member_sees_chat(l.chat_id, who) then
        perform public.start_look(l.table_id, l.chat_id, latest, who, true);
      end if;
    end loop;
    if skipped is not null then
      insert into public.listens (chat_id, table_id, since, due_at) values (l.chat_id, l.table_id, skipped, now() + interval '5 seconds')
        on conflict (chat_id) do update set since = least(public.listens.since, excluded.since), due_at = least(public.listens.due_at, excluded.due_at);
    end if;
  end loop;
  return n;
end;
$_$;

CREATE OR REPLACE FUNCTION public.notes_now() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  ch public.chats;
  seat uuid;
  n integer := 0;
begin
  update public.jobs set status = 'skipped', lease_until = null, error = 'nobody picked it up'
   where kind = 'notes' and ((status = 'queued' and created_at < now() - interval '10 minutes')
                          or (status = 'running' and lease_until < now() - interval '2 minutes'));
  for ch in select * from public.chats c where c.notes and c.set_up and c.answers <> 'off' loop
    continue when exists (select 1 from public.jobs j where j.chat_id = ch.id and j.kind = 'notes' and j.status in ('queued', 'running'));
    continue when not exists (select 1 from public.messages m where m.chat_id = ch.id and m.kind in ('chat', 'answer')
                                and m.created_at > coalesce(ch.noted_at, '-infinity'::timestamptz));
    continue when (select max(m.created_at) from public.messages m where m.chat_id = ch.id) > now() - interval '60 seconds'
              and (select count(*) from public.messages m where m.chat_id = ch.id and m.kind in ('chat', 'answer')
                     and m.created_at > coalesce(ch.noted_at, '-infinity'::timestamptz)) < 15;
    -- Kept by the Claude of whoever made the chat, and only once they have written there since the last notes: what
    -- other people say never starts someone's AI.
    select cn.member_id into seat
      from public.connections cn join public.members mem on mem.id = cn.member_id and mem.role in ('owner', 'developer') and mem.removed_at is null
     where cn.member_id = ch.created_by and cn.revoked_at is null and cn.kind = 'claude' and cn.last_seen > now() - interval '60 seconds'
       and public.member_sees_chat(ch.id, cn.member_id)
       and exists (select 1 from public.messages m where m.chat_id = ch.id and m.member_id = cn.member_id and m.kind = 'chat' and not m.by_ai
                     and m.created_at > coalesce(ch.noted_at, '-infinity'::timestamptz))
     limit 1;
    continue when seat is null;
    insert into public.jobs (table_id, chat_id, member_id, asked_by, kind) values (ch.table_id, ch.id, seat, seat, 'notes');
    n := n + 1;
  end loop;
  return n;
end;
$$;

CREATE OR REPLACE FUNCTION public.client_say(t uuid, body text, files jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  me public.members;
  words text := btrim(coalesce(body, ''));
  ai public.connections;
  sb public.sandboxes;
  line uuid;
  job uuid;
  req uuid;
  has boolean := coalesce(jsonb_array_length(files), 0) > 0;
begin
  -- One of this person's messages at a time, so two sent together cannot both slip under a limit.
  -- Still at the table is checked again once the row is ours: taken off while this waited for it, they are not.
  select * into me from public.members where id = public.client_seat(t) and removed_at is null for update;
  if not found or me.role <> 'client' then
    raise exception 'only the client asks here';
  end if;
  if char_length(words) = 0 and not has then
    raise exception 'ask for something';
  end if;
  if char_length(words) = 0 then
    words := left((select string_agg(f ->> 'name', ', ') from jsonb_array_elements(files) f), 500);
  end if;
  if public.client_said_lately(me.id) + (select count(*) from public.sandbox_changes c where c.member_id = me.id and c.created_at > now() - interval '1 hour' and not c.test)::integer >= 60 then
    raise exception 'that is a lot of requests in one hour, try again a little later';
  end if;
  -- Something attached is for people to look at: it goes straight to the team as a request, with the files on it.
  if has then
    req := public.pass_on_request(me.id, words, null, null, true);
    perform public.take_files(t, me.id, files, (select r.message_id from public.requests r where r.id = req));
    update public.messages mm set meta = mm.meta || jsonb_build_object('files',
        (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'mime', a.mime, 'size', a.size, 'path', a.path, 'kind', a.kind) order by a.created_at), '[]'::jsonb)
           from public.attachments a where a.message_id = mm.id))
     where mm.id = (select r.message_id from public.requests r where r.id = req);
    update public.requests r set files = (select mm.meta -> 'files' from public.messages mm where mm.id = r.message_id) where r.id = req;
    return jsonb_build_object('request', req);
  end if;
  if char_length(words) > 4000 then
    raise exception 'that is a lot for one message; keep it under 4,000 characters';
  end if;

  -- A client with their own copy talks with the team: someone there has their own Claude build it (build_in_copy).
  select * into sb from public.sandboxes where member_id = me.id and mode = 'sandbox';

  select * into ai from public.connections
   where member_id = me.id and revoked_at is null and last_seen > now() - interval '60 seconds'
   order by last_seen desc limit 1;
  if not found or sb.member_id is not null or coalesce((select cs.answered_by from public.client_settings cs where cs.member_id = me.id), 'own') = 'table' then
    -- People answer: it reaches the team's chat at once. Said back in one line, not after every message, and not
    -- while someone from the team is already talking with them.
    insert into public.client_lines (table_id, member_id, who, body, by_table) values (t, me.id, 'client', words, true) returning id into line;
    req := public.pass_on_request(me.id, words, null, line, false);
    if not exists (select 1 from public.client_lines x where x.member_id = me.id and x.who in ('team', 'assistant') and x.by_table
                     and x.created_at > now() - interval '1 hour') then
      insert into public.client_lines (table_id, member_id, who, body, request_id, by_table)
        values (t, me.id, 'assistant', 'The team has your message. Someone will answer you here.', req, true);
    end if;
    return jsonb_build_object('line', line, 'request', req);
  end if;
  insert into public.client_lines (table_id, member_id, who, body) values (t, me.id, 'client', words) returning id into line;
  insert into public.jobs (table_id, member_id, kind, line_id) values (t, me.id, 'client', line) returning id into job;
  return jsonb_build_object('line', line, 'job', job);
end;
$$;

CREATE OR REPLACE FUNCTION public.prepare_client_sandbox(m uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  who public.members;
  seat uuid;
  name text;
  repo text;
begin
  select * into who from public.members where id = m and removed_at is null;
  if not found or not public.may(who.table_id, 'clients') then
    raise exception 'only the owner sets a copy up';
  end if;
  if who.role <> 'client' then
    raise exception 'a copy is for a client';
  end if;
  seat := public.copy_seat(who.table_id);
  if seat is null and public.copy_builder(who.table_id) is not null then
    raise exception 'only % can do this: their computer builds this table''s copies, and their Claude has to be on',
      (select split_part(x.display_name, ' ', 1) from public.members x where x.id = public.copy_builder(who.table_id));
  end if;
  if seat is null then
    raise exception 'connect your own Claude first: it is what makes the copy';
  end if;
  select tc.repo_url into repo from public.table_code tc where tc.table_id = who.table_id;
  if repo is null then
    raise exception 'set where the code is first (Settings, General): a copy is a branch of the table''s repository, which your hosting builds';
  end if;
  if not exists (select 1 from public.connections cn where cn.member_id = seat and cn.revoked_at is null and cn.kind = 'claude'
                  and (public.same_repo(cn.use_repo, repo) or public.same_repo(cn.limits -> 'reads' ->> 'repo', repo))) then
    raise exception '%''s Claude has not said yes to %. In their AI window, press Use it, so the copy lands there, where your hosting builds it.',
      (select split_part(m.display_name, ' ', 1) from public.members m where m.id = seat), repo;
  end if;
  insert into public.sandboxes (member_id, table_id, mode, branch)
    values (m, who.table_id, 'chat', 'longtable/sandbox-'
      || coalesce(nullif(btrim(left(regexp_replace(lower(who.display_name), '[^a-z0-9]+', '-', 'g'), 30), '-'), ''), 'client')
      || '-' || left(m::text, 8))
    on conflict (member_id) do nothing;
  insert into public.table_sandbox (table_id) values (who.table_id) on conflict (table_id) do nothing;
  select s.branch into name from public.sandboxes s where s.member_id = m;
  if not exists (select 1 from public.jobs j where j.subject = m and j.kind = 'sandbox' and j.change_id is null and j.status in ('queued', 'running')) then
    insert into public.jobs (table_id, member_id, kind, subject) values (who.table_id, seat, 'sandbox', m);
  end if;
  return name;
end;
$$;

CREATE OR REPLACE FUNCTION public.set_client_sandbox(m uuid, enabled boolean, made_up_data boolean DEFAULT false, no_real_keys boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  who public.members;
  seat uuid;
begin
  select * into who from public.members where id = m and removed_at is null;
  if not found or not public.may(who.table_id, 'clients') then
    raise exception 'only the owner decides what a client can do';
  end if;
  if who.role <> 'client' then
    raise exception 'a sandbox is for a client';
  end if;
  if enabled and not exists (select 1 from public.sandboxes s where s.member_id = m and s.url is not null) then
    raise exception 'set the copy up first: it needs an address to open at';
  end if;
  -- Only the owner can answer these two, and a copy is not given until they have.
  if enabled and not (coalesce(made_up_data, false) and coalesce(no_real_keys, false)) then
    raise exception 'a copy is given only once you have said its previews run on made-up data and hold no real keys';
  end if;
  insert into public.sandboxes (member_id, table_id, mode, branch)
    values (m, who.table_id, case when enabled then 'sandbox' else 'chat' end, 'longtable/sandbox-'
      || coalesce(nullif(btrim(left(regexp_replace(lower(who.display_name), '[^a-z0-9]+', '-', 'g'), 30), '-'), ''), 'client')
      || '-' || left(m::text, 8))
    on conflict (member_id) do update set mode = excluded.mode;
  if enabled then
    update public.sandboxes set ticked_by = public.my_member_id(who.table_id), ticked_at = now() where member_id = m;
  end if;
  insert into public.table_sandbox (table_id) values (who.table_id) on conflict (table_id) do nothing;
  -- What the owner tried in the copy while setting it up is not the client's: the copy goes back to the product as
  -- it stands before it is theirs. The connection does it, with no AI asked anything.
  if enabled and exists (select 1 from public.sandbox_changes c where c.member_id = m and c.test and c.status = 'ready')
     and not exists (select 1 from public.sandbox_changes c where c.member_id = m and not c.test) then
    seat := public.copy_seat(who.table_id);
    if seat is null then
      raise exception 'turn your own Claude on first: it puts the copy back as it was before the client gets it';
    end if;
    insert into public.jobs (table_id, member_id, kind, subject, brief) values (who.table_id, seat, 'sandbox', m, 'fresh');
  end if;
  -- The client's page hears that what it can do has changed.
  perform realtime.send(jsonb_build_object('table', 'sandbox_changes', 'record', jsonb_build_object('id', m, 'status', 'mode')),
    'UPDATE', 'client:' || who.table_id::text || ':' || m::text, true);
  perform public.log_activity(who.table_id, public.my_member_id(who.table_id), case when enabled then 'sandbox.given' else 'sandbox.taken' end, m,
    jsonb_build_object('name', who.display_name));
end;
$$;

CREATE OR REPLACE FUNCTION public.set_copy_builder(t uuid, m uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.may(t, 'clients') then
    raise exception 'only the owner sets this';
  end if;
  if m is not null and not exists (select 1 from public.members x where x.id = m and x.table_id = t
                                     and x.role in ('owner', 'developer') and x.removed_at is null) then
    raise exception 'copies are built on the computer of someone on the team';
  end if;
  insert into public.table_sandbox (table_id, builder) values (t, m)
    on conflict (table_id) do update set builder = excluded.builder;
  perform public.log_activity(t, public.my_member_id(t), 'sandbox.builder', null, jsonb_build_object('builder', m));
end;
$$;

CREATE OR REPLACE FUNCTION public.team_sandbox_change(m uuid, body text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  sb public.sandboxes;
  words text := btrim(coalesce(body, ''));
  seat uuid;
  change uuid;
begin
  select * into sb from public.sandboxes where member_id = m;
  if not found or not public.may(sb.table_id, 'clients') or not exists (select 1 from public.members x where x.id = m and x.removed_at is null) then
    raise exception 'that copy is not yours to try';
  end if;
  if char_length(words) = 0 or char_length(words) > 4000 then
    raise exception 'say what to change, in up to 4,000 characters';
  end if;
  if (select count(*) from public.sandbox_changes c where c.member_id = m and c.test and c.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'that is a lot of tests in one hour';
  end if;
  seat := public.copy_seat(sb.table_id);
  if seat is null then
    raise exception 'your own Claude has to be on for this, on the computer that builds the copies';
  end if;
  insert into public.sandbox_changes (table_id, member_id, words, test) values (sb.table_id, m, words, true) returning id into change;
  insert into public.jobs (table_id, member_id, kind, change_id) values (sb.table_id, seat, 'sandbox', change);
  return change;
end;
$$;

CREATE OR REPLACE FUNCTION public.client_undo_change(t uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  me public.members;
  ch public.sandbox_changes;
begin
  select * into me from public.members where id = public.client_seat(t);
  if not found or me.role <> 'client' or me.removed_at is not null then
    raise exception 'only the client changes their copy';
  end if;
  if exists (select 1 from public.sandbox_changes x where x.member_id = me.id and x.undone = 'undoing') then
    raise exception 'one is already being taken back';
  end if;
  select * into ch from public.sandbox_changes x
   where x.member_id = me.id and x.status = 'ready' and x.undone is null and not x.test and x.commit is not null
   order by x.created_at desc limit 1 for update;
  if not found then
    raise exception 'there is nothing to take back';
  end if;
  if not public.undo_in_copy(ch) then
    raise exception 'ask the team to take it back: one of them does it from their side';
  end if;
  perform public.log_activity(t, me.id, 'sandbox.undo', ch.id, '{}'::jsonb);
  return ch.id;
end;
$$;

-- What a client asked for, built in their own copy by the Claude of the team member who presses it.
create or replace function public.build_in_copy(req uuid) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  r public.requests;
  seat uuid;
  change uuid;
begin
  select * into r from public.requests where id = req for update;
  if not found or not public.may(r.table_id, 'clients') then
    raise exception 'that is not yours to build';
  end if;
  if not exists (select 1 from public.sandboxes s join public.members m on m.id = s.member_id and m.removed_at is null
                  where s.member_id = r.member_id and s.mode = 'sandbox') then
    raise exception 'that client has no copy of their own';
  end if;
  if exists (select 1 from public.sandbox_changes c where c.from_request = req and c.status in ('working', 'ready')
               and c.undone is distinct from 'undone' and c.verdict is distinct from 'no') then
    raise exception 'that one is already in their copy';
  end if;
  seat := public.copy_seat(r.table_id);
  if seat is null then
    if public.copy_builder(r.table_id) is not null and public.copy_builder(r.table_id) is distinct from public.my_member_id(r.table_id) then
      raise exception 'only % can build in copies here: their computer builds them',
        (select split_part(x.display_name, ' ', 1) from public.members x where x.id = public.copy_builder(r.table_id));
    end if;
    raise exception 'your own Claude has to be on to build it';
  end if;
  insert into public.sandbox_changes (table_id, member_id, words, from_request) values (r.table_id, r.member_id, left(r.body, 4000), req) returning id into change;
  insert into public.jobs (table_id, member_id, kind, change_id) values (r.table_id, seat, 'sandbox', change);
  perform public.log_activity(r.table_id, seat, 'sandbox.asked', change, jsonb_build_object('request', req));
  return change;
end;
$$;
revoke all on function public.build_in_copy(uuid) from public, anon;
grant execute on function public.build_in_copy(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.tick() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  s integer := extract(epoch from now())::integer;
begin
  begin perform public.listen_now(); exception when others then raise warning 'tripwire: listen_now %', sqlerrm; end;
  if s % 2 = 0 then
    begin perform public.deliver_due(); exception when others then raise warning 'tripwire: deliver_due %', sqlerrm; end;
  end if;
  if s % 5 = 0 then
    begin perform public.client_job_timeouts(); exception when others then raise warning 'tripwire: client_job_timeouts %', sqlerrm; end;
    begin perform public.fire_schedules(); exception when others then raise warning 'tripwire: fire_schedules %', sqlerrm; end;
  end if;
  if s % 10 = 0 then
    begin perform public.close_sandbox(); exception when others then raise warning 'tripwire: close_sandbox %', sqlerrm; end;
  end if;
end;
$$;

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
      -- Checked again as it is handed out: an AI works only for its own person.
      and (kind = 'keep' or public.job_person(jobs) = member_id)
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
    -- Nothing on a person's computer is sent for other people's AIs: none of them works on this person's request.
    'share_paths', false,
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

CREATE OR REPLACE FUNCTION public.runner_finish(token text, job uuid, answer text, info jsonb DEFAULT '{}'::jsonb) RETURNS uuid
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
    -- One built from a client's request is not passed on again: the request is already the team's.
    if coalesce((info ->> 'pass_on')::boolean, false) and (ch.test or ch.from_request is not null) then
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
      -- Done by the Claude of whoever asked, which is the one that heard them.
      perform public.start_look(j.table_id, j.chat_id, j.question_id, j.member_id, false);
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
