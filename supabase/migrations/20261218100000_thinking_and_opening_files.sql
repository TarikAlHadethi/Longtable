-- Seeing its thinking (checklist 14), as Claude Code shows it at home: the short summaries of what it thinks, for the
-- person's own requests. Only the person whose AI it is reads them: what it thinks over can hold their own notes and
-- memory, so it is kept apart from the job (which the team reads) and read only through my_thinking.
create table if not exists public.job_thinking (
  job_id uuid primary key references public.jobs(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  words text not null default '',
  at timestamptz not null default now()
);
alter table public.job_thinking enable row level security;
revoke all on public.job_thinking from anon, authenticated;

create or replace function public.runner_thinking(token text, job uuid, words text) returns boolean
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  c public.connections := public.connection_for(token);
begin
  if not exists (select 1 from public.jobs j where j.id = job and j.member_id = c.member_id and j.status in ('running', 'done')) then return false; end if;
  insert into public.job_thinking (job_id, member_id, words, at)
  values (job, c.member_id, left(public.hide_secrets(left(coalesce(words, ''), 24000)), 20000), now())
  on conflict (job_id) do update set words = excluded.words, at = now();
  return true;
end;
$$;
revoke all on function public.runner_thinking(text, uuid, text) from public;
grant execute on function public.runner_thinking(text, uuid, text) to anon;

-- The thinking of these jobs that is the caller's own AI's, and nobody else's.
create or replace function public.my_thinking(jobs uuid[]) returns table (job_id uuid, words text)
    language sql stable security definer
    set search_path to ''
    as $$
  select t.job_id, t.words from public.job_thinking t
    join public.members m on m.id = t.member_id
   where t.job_id = any(jobs[1:50]) and m.user_id = auth.uid() and m.removed_at is null;
$$;
revoke all on function public.my_thinking(uuid[]) from public, anon;
grant execute on function public.my_thinking(uuid[]) to authenticated;
