-- Typing goes over its own channel (13 Dec 2026). The bars over the box were told through the team's presence, and the
-- realtime server allows each person only five presence changes in thirty seconds: writing two or three messages in a
-- row (a start and a stop each) closed that person's whole team channel. Each table now has `typing:<table>`, where the
-- team says who is typing in which chat, as `cursor:<table>` says where they point. Only the team of that table may
-- listen or send there. What goes over it is a member id and a chat id; nothing is stored.

create function public.typing_topic_table_id(topic text)
returns uuid language sql immutable set search_path = '' as $$
  select case when topic ~ '^typing:[0-9a-f-]{36}$' then substring(topic from 8)::uuid else null end;
$$;
revoke all on function public.typing_topic_table_id(text) from public, anon;
grant execute on function public.typing_topic_table_id(text) to authenticated;

create policy "the team hears who is typing" on realtime.messages for select to authenticated
  using (public.is_team(public.typing_topic_table_id(realtime.topic())));
create policy "the team says it is typing" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and public.is_team(public.typing_topic_table_id(realtime.topic())));
