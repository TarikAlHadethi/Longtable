-- Scheduled and repeating requests (18 Dec 2026, item 16 of his list of what Claude Code has and Longtable lacks):
-- "every morning at 9, check the build and tell me what broke". Each is a person's own: their words, said in one chat,
-- at a time in their own time zone, once or again and again. When it comes due it is asked as them, exactly as if they
-- had sent it (start_round), and only while their own Claude is on: a computer that is off is waited for, and the run
-- that follows says it ran late. Missed times are never piled up: one late run, then the next time from now.
-- Only its person reads, pauses or deletes it (functions only; the table has no policies).

create table if not exists public.schedules (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.tables (id) on delete cascade,
  chat_id uuid not null references public.chats (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  words text not null check (char_length(words) between 1 and 2000),
  repeat text not null check (repeat in ('once', 'hourly', 'daily', 'weekdays', 'weekly')),
  at_time time,
  weekday int check (weekday between 0 and 6),
  tz text not null default 'UTC',
  next_at timestamptz,
  paused boolean not null default false,
  last_at timestamptz,
  runs int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists schedules_due_idx on public.schedules (next_at) where not paused;
create index if not exists schedules_member_idx on public.schedules (member_id);
alter table public.schedules enable row level security;
revoke all on public.schedules from public, anon, authenticated;

-- The next time a repeating request comes due after a moment, in its person's own time zone.
create or replace function public.next_run(rep text, at_time time, weekday int, tz text, after timestamptz) returns timestamptz
  language plpgsql stable set search_path to ''
as $$
declare
  local timestamp := after at time zone tz;
  d date := local::date;
  cand timestamptz;
  i int;
begin
  if rep = 'hourly' then
    cand := (date_trunc('hour', local) + make_interval(mins => extract(minute from coalesce(at_time, '00:00'::time))::int)) at time zone tz;
    if cand <= after then cand := cand + interval '1 hour'; end if;
    return cand;
  end if;
  if rep in ('daily', 'weekdays', 'weekly') then
    for i in 0..8 loop
      cand := ((d + i) + at_time) at time zone tz;
      if cand > after
         and (rep = 'daily'
              or (rep = 'weekdays' and extract(isodow from d + i) between 1 and 5)
              or (rep = 'weekly' and extract(dow from d + i)::int = weekday)) then
        return cand;
      end if;
    end loop;
  end if;
  return null;
end;
$$;
revoke all on function public.next_run(text, time, int, text, timestamptz) from public, anon, authenticated;

create or replace function public.add_schedule(c uuid, words text, rep text, at timestamptz default null,
                                               at_time text default null, weekday int default null, tz text default 'UTC')
  returns uuid
  language plpgsql security definer set search_path to ''
as $$
declare
  t uuid;
  me uuid;
  w text := btrim(coalesce(words, ''));
  zone text := coalesce(nullif(btrim(tz), ''), 'UTC');
  hm time;
  first timestamptz;
  new_id uuid;
begin
  select ch.table_id into t from public.chats ch where ch.id = c;
  if t is null or not public.can_see_chat(c) or not (select ch.set_up from public.chats ch where ch.id = c) then
    raise exception 'only the team can schedule in a chat they are in';
  end if;
  if (select ch.answers from public.chats ch where ch.id = c) = 'off' then raise exception 'no AI hears this chat'; end if;
  me := public.my_member_id(t);
  if (select role from public.members where id = me) not in ('owner', 'developer') then raise exception 'only the team can schedule'; end if;
  if w = '' then raise exception 'say what to do'; end if;
  if char_length(w) > 2000 then raise exception 'keep it to 2,000 characters'; end if;
  if rep not in ('once', 'hourly', 'daily', 'weekdays', 'weekly') then raise exception 'pick when it runs'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = zone) then zone := 'UTC'; end if;
  if (select count(*) from public.schedules s where s.member_id = me) >= 20 then raise exception 'twenty scheduled requests is the most at a table'; end if;
  if rep = 'once' then
    if at is null or at < now() - interval '1 minute' then raise exception 'pick a time that has not passed'; end if;
    if at > now() + interval '1 year' then raise exception 'pick a time within a year'; end if;
    first := at;
  else
    begin hm := coalesce(at_time, '09:00')::time; exception when others then raise exception 'pick a time of day'; end;
    if rep = 'weekly' and (weekday is null or weekday not between 0 and 6) then raise exception 'pick a day of the week'; end if;
    first := public.next_run(rep, hm, weekday, zone, now());
  end if;
  insert into public.schedules (table_id, chat_id, member_id, words, repeat, at_time, weekday, tz, next_at)
    values (t, c, me, w, rep, case when rep = 'once' then null else hm end, case when rep = 'weekly' then weekday end, zone, first)
    returning schedules.id into new_id;
  perform public.log_activity(t, me, 'schedule.added', c, jsonb_build_object('repeat', rep));
  return new_id;
end;
$$;

-- One's own scheduled requests at a table, soonest first.
create or replace function public.my_schedules(t uuid) returns jsonb
  language sql stable security definer set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'chat_id', s.chat_id, 'chat', ch.name, 'words', s.words,
           'repeat', s.repeat, 'at_time', to_char(s.at_time, 'HH24:MI'), 'weekday', s.weekday, 'tz', s.tz,
           'next_at', s.next_at, 'paused', s.paused, 'last_at', s.last_at, 'runs', s.runs) order by s.paused, s.next_at), '[]'::jsonb)
    from public.schedules s join public.chats ch on ch.id = s.chat_id
   where s.table_id = t and s.member_id = public.my_member_id(t) and public.can_see_chat(s.chat_id);
$$;

create or replace function public.set_schedule_paused(s uuid, paused boolean) returns void
  language plpgsql security definer set search_path to ''
as $$
declare
  row_ public.schedules;
begin
  select * into row_ from public.schedules where id = s for update;
  if row_.id is null or row_.member_id is distinct from public.my_member_id(row_.table_id) then raise exception 'not yours'; end if;
  update public.schedules set paused = set_schedule_paused.paused,
    -- Back on: the next time from now, never the times it missed while paused.
    next_at = case when not set_schedule_paused.paused and row_.repeat <> 'once' then public.next_run(row_.repeat, row_.at_time, row_.weekday, row_.tz, now()) else row_.next_at end
   where id = s;
end;
$$;

create or replace function public.delete_schedule(s uuid) returns void
  language plpgsql security definer set search_path to ''
as $$
declare
  row_ public.schedules;
begin
  select * into row_ from public.schedules where id = s for update;
  if row_.id is null or row_.member_id is distinct from public.my_member_id(row_.table_id) then raise exception 'not yours'; end if;
  delete from public.schedules where id = s;
end;
$$;

-- What has come due is asked as its person, while their own Claude is on. Run by tick() every five seconds.
create or replace function public.fire_schedules() returns integer
  language plpgsql security definer set search_path to ''
as $$
declare
  s public.schedules;
  q uuid;
  fired int := 0;
  late boolean;
begin
  for s in select * from public.schedules where not paused and next_at <= now() order by next_at limit 20 for update skip locked loop
    -- Someone taken off the table, or a chat they can no longer see or that no AI hears: it goes.
    if exists (select 1 from public.members m where m.id = s.member_id and m.removed_at is not null)
       or not public.member_sees_chat(s.chat_id, s.member_id)
       or (select ch.answers from public.chats ch where ch.id = s.chat_id) = 'off' then
      delete from public.schedules where id = s.id;
      continue;
    end if;
    -- Their own Claude is off: wait for it, as a request they sent would.
    if not exists (select 1 from public.connections cn where cn.member_id = s.member_id and cn.revoked_at is null
                    and cn.kind = 'claude' and cn.last_seen > now() - interval '90 seconds') then
      continue;
    end if;
    late := now() - s.next_at > interval '2 minutes';
    perform set_config('longtable.asked', '1', true);
    insert into public.messages (table_id, chat_id, member_id, body, meta)
      values (s.table_id, s.chat_id, s.member_id, s.words,
              jsonb_build_object('scheduled', s.id, 'repeat', s.repeat, 'due', s.next_at) || case when late then jsonb_build_object('late', true) else '{}'::jsonb end)
      returning id into q;
    perform public.start_round(s.table_id, s.chat_id, q, s.member_id);
    if s.repeat = 'once' then
      delete from public.schedules where id = s.id;
    else
      update public.schedules set last_at = now(), runs = runs + 1,
        next_at = public.next_run(s.repeat, s.at_time, s.weekday, s.tz, now()) where id = s.id;
    end if;
    fired := fired + 1;
  end loop;
  return fired;
end;
$$;

revoke all on function public.add_schedule(uuid, text, text, timestamptz, text, int, text) from public, anon;
revoke all on function public.my_schedules(uuid) from public, anon;
revoke all on function public.set_schedule_paused(uuid, boolean) from public, anon;
revoke all on function public.delete_schedule(uuid) from public, anon;
revoke all on function public.fire_schedules() from public, anon, authenticated;
grant execute on function public.add_schedule(uuid, text, text, timestamptz, text, int, text) to authenticated;
grant execute on function public.my_schedules(uuid) to authenticated;
grant execute on function public.set_schedule_paused(uuid, boolean) to authenticated;
grant execute on function public.delete_schedule(uuid) to authenticated;

-- tick(), from its live definition, with scheduled requests fired every five seconds.
CREATE OR REPLACE FUNCTION public.tick() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  s integer := extract(epoch from now())::integer;
begin
  begin perform public.listen_now(); exception when others then raise warning 'tripwire: listen_now %', sqlerrm; end;
  if s % 2 = 0 then
    begin perform public.release_rounds(); exception when others then raise warning 'tripwire: release_rounds %', sqlerrm; end;
    begin perform public.advance_rounds(); exception when others then raise warning 'tripwire: advance_rounds %', sqlerrm; end;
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
