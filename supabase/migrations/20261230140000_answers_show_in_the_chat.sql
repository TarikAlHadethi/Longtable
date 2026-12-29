-- What a person answers their AI's question shows in the chat the moment they send it, under the question, with the AI
-- thinking beneath it; and it stays with the finished answer. Before, the card just closed and nothing showed.

create or replace function public.answer_question(a uuid, words text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  r public.approvals;
  clean text := btrim(coalesce(words, ''));
begin
  select * into r from public.approvals where id = a for update;
  if not found or r.member_id <> public.my_member_id(r.table_id) then
    raise exception 'only the person whose AI asked can answer';
  end if;
  if r.kind <> 'question' then
    raise exception 'that is a request to allow, not a question';
  end if;
  if r.status <> 'waiting' then
    raise exception 'this question was already answered, or its work has ended';
  end if;
  if clean = '' then
    raise exception 'an answer cannot be empty';
  end if;
  update public.approvals set status = 'allowed', answer = left(clean, 2000), decided_at = now() where id = a;
  -- Shown in the chat at once, for everyone in it, under what was asked; and its AI is no longer waiting for it.
  update public.jobs j
     set said = j.said || jsonb_build_array(jsonb_build_object('at', clock_timestamp(), 'who', 'person', 'asked', left(public.kept_shell(r.summary, 1200), 600), 'text', left(public.kept_shell(clean, 2000), 2000))),
         progress = '"Thinking',
         steps = (select coalesce(jsonb_agg(case when s ->> 'kind' = 'ask' and s ->> 'state' = 'running' then s || jsonb_build_object('state', 'done', 'end', now()) else s end order by n), '[]'::jsonb)
                    from jsonb_array_elements(j.steps) with ordinality e(s, n))
   where j.id = r.job_id and j.status = 'running';
  perform realtime.send(jsonb_build_object('table', 'approvals', 'record', jsonb_build_object('id', a, 'member_id', r.member_id)),
    'UPDATE', 'team:' || r.table_id::text, true);
end;
$$;

create or replace function public.say_status(j public.jobs, q public.messages) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  mins int := floor(extract(epoch from now() - coalesce(j.started_at, j.created_at)) / 60);
  took text;
  who text;
  last text := (select v ->> 'text' from jsonb_array_elements(j.said) with ordinality e(v, n) where not (v ? 'who') order by n desc limit 1);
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

create function public.mark_answers() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  given jsonb;
begin
  if new.by_ai and new.kind = 'answer' and new.meta ? 'job' then
    select jsonb_agg(v - 'who' order by n) into given
      from public.jobs j, jsonb_array_elements(j.said) with ordinality e(v, n) where j.id::text = new.meta ->> 'job' and v ->> 'who' = 'person';
    if given is not null then new.meta := new.meta || jsonb_build_object('answered', given); end if;
  end if;
  return new;
end;
$$;
revoke all on function public.mark_answers() from public, anon, authenticated;
create trigger messages_mark_answers before insert on public.messages for each row execute function public.mark_answers();
