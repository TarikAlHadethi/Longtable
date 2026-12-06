-- "nice so whats left for either of us" never reached the listener: the free check reads a request word only after
-- leading ok/so/hey, and "nice" was not one of those, nor was "whats" the word "what". Common openers (nice, cool,
-- thanks, lol...) are passed over the same way, and the run-together question words count.

CREATE OR REPLACE FUNCTION public.listen_now() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  l public.listens;
  who uuid;
  strong boolean;
  weak boolean;
  after_ai boolean;
  latest uuid;
  seat uuid;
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
    seat := public.final_seat_now(l.table_id);
    continue when seat is null;
    -- Was the last thing said before these messages said by an AI, a little while ago?
    skipped := null;
    after_ai := coalesce((select p.by_ai from public.messages p
                           where p.chat_id = l.chat_id and p.kind in ('chat', 'answer') and p.created_at < l.since
                             and p.created_at > l.since - interval '15 minutes'
                           order by p.created_at desc limit 1), false);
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
      select coalesce(bool_or(char_length(m.body) >= 40
                 or m.meta ? 'files'
                 or public.has_command(m.body) or m.body ~* '\?|@|\m(ai|ais|claude|claudes|chatgpt|gpt|gpts|codex|table|longtable)\M'
                 or regexp_replace(m.body, '^\s*((ok|okay|so|alright|right|and|also|now|yo|hey|hi|hello|nice|cool|great|good|perfect|awesome|sweet|thanks|thank you|thx|ty|lol|haha|bet|oh|ah|hmm|well|btw|wait|anyway|anyways)[\s,.!]+)+', '', 'i') ~* '^\s*(can|could|would|will|please|pls|make|add|fix|change|update|remove|delete|build|write|check|look|why|how|what|where|when|which|who|whats|what''s|hows|how''s|wheres|where''s|whos|who''s|whens|when''s|whys|why''s|anything|any|should|is|are|does|do|did|implement|create|refactor|rename|move|review|explain|tell|show|find|lets|let''s|try|use|set|put|run|test|ship|revert|undo|continue|resume|pick|carry|keep|finish|retry|restart|redo|start|stop)\M'), false),
             coalesce(bool_or(m.body ~* '^\s*(yes|yeah|yep|no|nah|ok|okay|sure|go)\M'), false)
        into strong, weak
        from public.messages m
       where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai and m.created_at >= l.since and not public.message_taken(m.id) and m.member_id = who;
      -- Anything said straight after an AI spoke is heard, whatever its shape: it is most likely an answer to it.
      -- In a chat whose AIs answer only when named, only a message that names one (or runs a command) is heard.
      if (select ch.answers from public.chats ch where ch.id = l.chat_id) = 'named' then
        continue when not exists (select 1 from public.messages m where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai
          and m.created_at >= l.since and m.member_id = who and not public.message_taken(m.id)
          and (public.has_command(m.body) or m.body ~* '@|\m(ai|ais|claude|claudes|chatgpt|gpt|gpts|codex|table|longtable)\M'));
      else
        continue when not (strong or after_ai);
      end if;
      select m.id into latest from public.messages m
       where m.chat_id = l.chat_id and m.kind = 'chat' and not m.by_ai and m.created_at >= l.since and not public.message_taken(m.id) and m.member_id = who
       order by m.created_at desc limit 1;
      -- A message that was asked outright already has the AIs on it.
      -- A message that was asked outright already has the AIs on it, and one already heard is not heard again (the chat's
      -- window can reach back over it while someone's own run takes their words).
      continue when latest is null or exists (select 1 from public.jobs j where j.question_id = latest);
      insert into public.jobs (table_id, chat_id, member_id, question_id, kind) values (l.table_id, l.chat_id, seat, latest, 'listen');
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
