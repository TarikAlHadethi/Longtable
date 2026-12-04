-- Since 22 Nov a question the AIs talk over is answered by the asker's own look, which carries the round's id. Files its
-- Claude shared were held back as if it were a part writing to the back room, so they never reached the answer.
-- Now only a job whose message is a back-room view waits; the job that wrote the answer takes its own files and every
-- part of its round's.
create or replace function public.runner_attach_answer(token text, job uuid) returns integer
  language plpgsql security definer
  set search_path to ''
as $$
declare
  c public.connections := public.connection_for(token);
  j public.jobs;
  answers boolean;
  files jsonb;
begin
  select * into j from public.jobs where id = job and member_id = c.member_id;
  if not found or j.result_message_id is null then
    return 0;
  end if;
  -- A part of a round (its work, a view, a review) writes to the back room: its files wait for the round's one answer,
  -- which takes the files of every part of the round.
  select m.kind <> 'view' into answers from public.messages m where m.id = j.result_message_id;
  if j.round is not null and not coalesce(answers, false) then
    return 0;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'mime', a.mime, 'size', a.size, 'path', a.path, 'kind', a.kind) order by a.created_at), '[]'::jsonb)
    into files from public.attachments a
   where a.message_id is null and a.table_id = j.table_id
     and (a.job_id = j.id or (j.round is not null and a.job_id in (select rj.id from public.jobs rj where rj.round = j.round)));
  if jsonb_array_length(files) = 0 then
    return 0;
  end if;
  update public.attachments a set message_id = j.result_message_id
   where a.message_id is null and a.table_id = j.table_id
     and (a.job_id = j.id or (j.round is not null and a.job_id in (select rj.id from public.jobs rj where rj.round = j.round)));
  update public.messages set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('files', coalesce(meta -> 'files', '[]'::jsonb) || files)
   where id = j.result_message_id;
  return jsonb_array_length(files);
end;
$$;

-- The files already held back that way go on the answers they were shared for.
do $$
declare
  j record;
  files jsonb;
begin
  for j in
    select distinct jb.id, jb.table_id, jb.result_message_id
      from public.attachments a
      join public.jobs jb on jb.id = a.job_id
      join public.messages m on m.id = jb.result_message_id
     where a.message_id is null and jb.round is not null and m.kind <> 'view'
  loop
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'mime', a.mime, 'size', a.size, 'path', a.path, 'kind', a.kind) order by a.created_at), '[]'::jsonb)
      into files from public.attachments a where a.job_id = j.id and a.message_id is null;
    update public.attachments set message_id = j.result_message_id where job_id = j.id and message_id is null;
    update public.messages set meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object('files', coalesce(meta -> 'files', '[]'::jsonb) || files)
     where id = j.result_message_id;
  end loop;
end;
$$;
