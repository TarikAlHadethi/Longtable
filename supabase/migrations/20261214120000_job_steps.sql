-- What each AI did on a request, step by step ("editing src/app/help/page.tsx", "running npm test"), kept on its job so a
-- finished answer can list them in the chat, as Claude lists its own. Built from what connections already report on their
-- heartbeat (runner_beat's note), so no connection change: a step is kept when it differs from the one before. Its words
-- between steps (a note starting with a quote mark) are kept in `said` already. At most 80 steps a job, keys hidden.
alter table public.jobs add column if not exists steps jsonb not null default '[]'::jsonb;

create or replace function public.runner_beat(token text, job uuid, note text default null::text) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
  clean text := nullif(left(public.hide_secrets(coalesce(note, '')), 120), '');
begin
  update public.jobs
     set lease_until = now() + interval '3 minutes', progress = clean,
         steps = case when clean is null or left(clean, 1) = '"' or jsonb_array_length(steps) >= 80
                        or steps -> -1 ->> 'text' is not distinct from clean then steps
                      else steps || jsonb_build_array(jsonb_build_object('at', now(), 'text', clean)) end
   where id = job and member_id = c.member_id and status = 'running';
  return found;
end;
$$;
