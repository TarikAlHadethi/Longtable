-- Nothing installed on a person's computer without asking them (17 Dec 2026). A feature that needs a program the
-- computer lacks (watching videos, video links, long PDFs, the terminal, opening pages) is asked of the computer's
-- owner on a card, Allow once / Always allow / Deny, with every program in it (what it is, its size, where it comes
-- from, its licence). The card is an approval of kind 'install', tied to the connection rather than a job, since a
-- teammate's request on their computer never waits for it. What they chose is kept on the computer itself; a change
-- made in their AI window is handed to it through connections.install_changes.

alter table public.approvals drop constraint approvals_kind_check;
alter table public.approvals add constraint approvals_kind_check check (kind = any (array['approve', 'question', 'install']));
alter table public.connections add column install_changes jsonb not null default '{}'::jsonb;
revoke select (install_changes) on public.connections from authenticated;

-- The card's contents, kept to what the connection names and cut to size: plain words, https links only.
create or replace function public.install_card(feature text, about jsonb) returns jsonb
    language sql immutable
    set search_path to ''
    as $$
  select jsonb_build_object(
    'feature', feature,
    'title', left(coalesce(about ->> 'title', feature), 60),
    'why', left(coalesce(about ->> 'why', ''), 200),
    'who', left(nullif(about ->> 'who', ''), 60),
    'mb', case when (about ->> 'mb') ~ '^[0-9]{1,6}$' then (about ->> 'mb')::int else 0 end,
    'programs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', left(p ->> 'name', 60),
               'what', left(p ->> 'what', 300),
               'mb', case when (p ->> 'mb') ~ '^[0-9]{1,6}$' then (p ->> 'mb')::int else 0 end,
               'from', left(p ->> 'from', 80),
               'url', case when p ->> 'url' ~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9/._~%+-]*)?$' then left(p ->> 'url', 200) end,
               'licence', left(p ->> 'licence', 40)))
        from (select p from jsonb_array_elements(case when jsonb_typeof(about -> 'programs') = 'array' then about -> 'programs' else '[]'::jsonb end) p
               where jsonb_typeof(p) = 'object' limit 12) picked), '[]'::jsonb));
$$;

create or replace function public.ask_install(cn public.connections, feature text, about jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  a uuid;
begin
  if feature not in ('recordings', 'links', 'pdfs', 'terminal', 'pages') then
    raise exception 'no such feature';
  end if;
  -- One card a feature at a time: asked again while it waits, the same card is kept.
  select id into a from public.approvals where connection_id = cn.id and kind = 'install' and tool = feature and status = 'waiting' limit 1;
  if a is not null then return a; end if;
  if (select count(*) from public.approvals where connection_id = cn.id and status = 'waiting') >= 20
     or (select count(*) from public.approvals where connection_id = cn.id and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'too many requests are waiting for an answer';
  end if;
  insert into public.approvals (table_id, connection_id, member_id, kind, tool, summary, options)
    values (cn.table_id, cn.id, cn.member_id, 'install', feature, left(coalesce(about ->> 'title', feature), 60), public.install_card(feature, about))
    returning id into a;
  perform realtime.send(jsonb_build_object('table', 'approvals', 'record', jsonb_build_object('id', a, 'member_id', cn.member_id)),
    'INSERT', 'team:' || cn.table_id::text, true);
  return a;
end;
$$;
revoke all on function public.ask_install(public.connections, text, jsonb) from public, anon, authenticated;

-- Asked by the connection itself, before a run (its owner's or anyone's request on their computer).
create or replace function public.runner_ask_install(token text, feature text, about jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
begin
  return public.ask_install(c, feature, about);
end;
$$;
revoke all on function public.runner_ask_install(text, text, jsonb) from public;
grant execute on function public.runner_ask_install(text, text, jsonb) to anon;

create or replace function public.runner_install_answer(token text, a uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  r public.approvals;
begin
  select * into r from public.approvals where id = a and connection_id = c.id and kind = 'install';
  if not found then raise exception 'no such request'; end if;
  return jsonb_build_object('status', r.status, 'always', r.always);
end;
$$;
revoke all on function public.runner_install_answer(text, uuid) from public;
grant execute on function public.runner_install_answer(text, uuid) to anon;

-- Asked from inside a person's own run (its approval server, with the job's key): a video link found mid-run.
create or replace function public.runner_ask_install_job(key text, feature text, about jsonb) returns uuid
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  j public.jobs := public.job_for_key(key);
  cn public.connections;
begin
  select * into cn from public.connections where member_id = j.member_id and table_id = j.table_id and revoked_at is null and kind = 'claude'
   order by last_seen desc nulls last limit 1;
  if not found then raise exception 'no connection'; end if;
  return public.ask_install(cn, feature, about);
end;
$$;
revoke all on function public.runner_ask_install_job(text, text, jsonb) from public;
grant execute on function public.runner_ask_install_job(text, text, jsonb) to anon;

create or replace function public.runner_install_answer_job(key text, a uuid) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  j public.jobs := public.job_for_key(key);
  r public.approvals;
begin
  select * into r from public.approvals where id = a and kind = 'install' and member_id = j.member_id and table_id = j.table_id;
  if not found then raise exception 'no such request'; end if;
  return jsonb_build_object('status', r.status, 'always', r.always);
end;
$$;
revoke all on function public.runner_install_answer_job(text, uuid) from public;
grant execute on function public.runner_install_answer_job(text, uuid) to anon;

-- A change in the person's own AI window: always, ask, never, or remove (what Longtable fetched goes).
create or replace function public.set_install_choice(conn uuid, feature text, choice text) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections;
begin
  select * into c from public.connections where id = conn and revoked_at is null;
  if not found or c.member_id is distinct from public.my_member_id(c.table_id) then
    raise exception 'only its own person decides what is installed on their computer';
  end if;
  if feature not in ('recordings', 'links', 'pdfs', 'terminal', 'pages') or choice not in ('always', 'ask', 'never', 'remove') then
    raise exception 'no such choice';
  end if;
  update public.connections set install_changes = install_changes || jsonb_build_object(feature, choice) where id = conn;
  -- Shown at once in their window; the computer confirms with its next report.
  update public.connections set limits = jsonb_set(coalesce(limits, '{}'::jsonb), array['installs', feature, 'choice'],
      to_jsonb(case when choice = 'remove' then 'ask' else choice end), true)
   where id = conn and jsonb_typeof(limits -> 'installs' -> feature) = 'object';
end;
$$;
revoke all on function public.set_install_choice(uuid, text, text) from public;
grant execute on function public.set_install_choice(uuid, text, text) to authenticated;

create or replace function public.runner_install_changes(token text) returns jsonb
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  got jsonb;
begin
  select install_changes into got from public.connections where id = c.id for update;
  if got is not null and got <> '{}'::jsonb then
    update public.connections set install_changes = '{}'::jsonb where id = c.id;
  end if;
  return coalesce(got, '{}'::jsonb);
end;
$$;
revoke all on function public.runner_install_changes(text) from public;
grant execute on function public.runner_install_changes(text) to anon;

CREATE OR REPLACE FUNCTION public.runner_report(token text, limits jsonb) RETURNS void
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
           -- What each feature that needs a program has on that computer (its own copy, fetched, or none), what its
           -- person chose (always, ask, never), and the megabytes Longtable fetched for it: known names only.
           'installs', case when jsonb_typeof(runner_report.limits -> 'installs') = 'object' then coalesce((
               select jsonb_object_agg(k, jsonb_build_object(
                        'state', case when v ->> 'state' in ('own', 'ours', 'partial', 'none') then v ->> 'state' else 'none' end,
                        'choice', case when v ->> 'choice' in ('always', 'ask', 'never') then v ->> 'choice' else 'ask' end,
                        'mb', case when (v ->> 'mb') ~ '^[0-9]{1,6}$' then (v ->> 'mb')::int else 0 end))
                 from jsonb_each(runner_report.limits -> 'installs') e(k, v)
                where k in ('recordings', 'links', 'pdfs', 'terminal', 'pages') and jsonb_typeof(v) = 'object'), '{}'::jsonb)
             else c.limits -> 'installs' end,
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

-- What a person changed for their computer goes to that computer only, never out on the team's channel.
CREATE OR REPLACE FUNCTION public.broadcast_connection_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  rec jsonb := jsonb_build_object('table', 'connections', 'record', to_jsonb(new) - 'token_hash' - 'commands' - 'local' - 'install_changes');
begin
  perform realtime.send(rec, tg_op, 'team:' || new.table_id::text, true);
  if exists (select 1 from public.members m where m.id = new.member_id and m.role = 'client') then
    perform realtime.send(rec, tg_op, 'client:' || new.table_id::text || ':' || new.member_id::text, true);
  end if;
  return null;
end;
$$;
