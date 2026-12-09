-- A person's computer, linked once to their Longtable account by the Longtable extension in Claude. After that, each
-- table only asks where on it their AI should work (an environment: a folder they use with Claude Code). The
-- per-table connection is still a `connections` row with its own token, so everything the connection does at a table
-- is unchanged; only how it gets there is new.

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  label text not null default '' check (char_length(label) <= 80),
  -- What it reported: the environments it can work in ({id, name, where}, home written as ~), its version.
  environments jsonb not null default '[]'::jsonb,
  version text,
  created_at timestamptz not null default now(),
  last_seen timestamptz,
  revoked_at timestamptz
);
alter table public.devices enable row level security;
create index devices_user_idx on public.devices (user_id) where revoked_at is null;
-- Read only through my_devices(); the token's hash is never readable.
revoke all on public.devices from anon, authenticated;

-- Linking: the extension asks for a code, opens the person's browser on it, the signed-in person says yes, and the
-- extension picks up its device token with a secret only it holds. A code alone never gives a token.
create table public.device_links (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  secret_hash text not null unique,
  label text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  claimed_by uuid references auth.users (id) on delete cascade,
  claimed_at timestamptz,
  device_id uuid references public.devices (id) on delete cascade,
  picked_up_at timestamptz
);
alter table public.device_links enable row level security;
revoke all on public.device_links from anon, authenticated;
create index device_links_time_idx on public.device_links (created_at);

alter table public.connections
  add column device_id uuid references public.devices (id) on delete cascade,
  add column env_id text,
  add column env_name text,
  -- The connection's token is made when its computer next checks in, and handed to that computer only.
  add column token_pending boolean not null default false;
grant select (env_name) on public.connections to authenticated;
create index connections_device_idx on public.connections (device_id) where revoked_at is null;

-- Eight letters and digits nobody misreads, shown as two fours.
create or replace function public.link_code() returns text
  language sql volatile set search_path to '' as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(b, i) % 32), 1), '' order by i)
    from (select extensions.gen_random_bytes(8) b) x, generate_series(0, 7) i
$$;
revoke all on function public.link_code() from public, anon, authenticated;

create or replace function public.device_link_start(device_label text default '') returns jsonb
  language plpgsql security definer set search_path to '' as $$
declare
  code text := public.link_code();
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  -- Anyone may ask (the extension has no account yet); a flood is refused, and old codes are cleared.
  delete from public.device_links where expires_at < now() - interval '1 day';
  if (select count(*) from public.device_links where created_at > now() - interval '1 minute') >= 120 then
    raise exception 'too many computers are linking right now; try again in a minute';
  end if;
  insert into public.device_links (code_hash, secret_hash, label)
    values (encode(extensions.digest(code, 'sha256'), 'hex'), encode(extensions.digest(secret, 'sha256'), 'hex'),
            left(btrim(coalesce(device_label, '')), 80));
  return jsonb_build_object('code', code, 'secret', secret);
end;
$$;
revoke all on function public.device_link_start(text) from public;
grant execute on function public.device_link_start(text) to anon, authenticated;

create or replace function public.open_link(code text) returns public.device_links
  language sql stable security definer set search_path to '' as $$
  select * from public.device_links
   where code_hash = encode(extensions.digest(upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex')
     and expires_at > now() and claimed_at is null
$$;
revoke all on function public.open_link(text) from public, anon, authenticated;

-- What the link page shows before the person says yes.
create or replace function public.device_link_preview(code text) returns jsonb
  language plpgsql stable security definer set search_path to '' as $$
declare l public.device_links := public.open_link(code);
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if l.id is null then return null; end if;
  return jsonb_build_object('label', l.label, 'created_at', l.created_at);
end;
$$;
revoke all on function public.device_link_preview(text) from public;
grant execute on function public.device_link_preview(text) to authenticated;

create or replace function public.device_link_claim(code text) returns void
  language plpgsql security definer set search_path to '' as $$
declare l public.device_links := public.open_link(code);
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if l.id is null then raise exception 'this link has run out; open Longtable in Claude again for a new one'; end if;
  update public.device_links set claimed_by = auth.uid(), claimed_at = now() where id = l.id and claimed_at is null;
end;
$$;
revoke all on function public.device_link_claim(text) from public;
grant execute on function public.device_link_claim(text) to authenticated;

-- The extension asks every few seconds. Once the person said yes, the device is made and its token handed over once.
create or replace function public.device_link_poll(secret text) returns jsonb
  language plpgsql security definer set search_path to '' as $$
declare
  l public.device_links;
  token text;
  dev uuid;
  who text;
begin
  select * into l from public.device_links
   where secret_hash = encode(extensions.digest(coalesce(secret, ''), 'sha256'), 'hex') for update;
  if not found or (l.claimed_at is null and l.expires_at < now()) then return jsonb_build_object('status', 'expired'); end if;
  if l.claimed_at is null then return jsonb_build_object('status', 'waiting'); end if;
  if l.picked_up_at is not null then return jsonb_build_object('status', 'expired'); end if;
  token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.devices (user_id, token_hash, label, last_seen)
    values (l.claimed_by, encode(extensions.digest(token, 'sha256'), 'hex'), l.label, now())
    returning id into dev;
  update public.device_links set device_id = dev, picked_up_at = now() where id = l.id;
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), split_part(u.email, '@', 1)) into who
    from auth.users u where u.id = l.claimed_by;
  return jsonb_build_object('status', 'linked', 'token', token, 'device_id', dev, 'name', who);
end;
$$;
revoke all on function public.device_link_poll(text) from public;
grant execute on function public.device_link_poll(text) to anon, authenticated;

create or replace function public.device_for(token text) returns public.devices
  language plpgsql security definer set search_path to '' as $$
declare d public.devices;
begin
  select * into d from public.devices
   where token_hash = encode(extensions.digest(coalesce(token, ''), 'sha256'), 'hex') and revoked_at is null;
  if not found then raise exception 'this computer was unlinked; open Longtable in Claude to link it again'; end if;
  return d;
end;
$$;
revoke all on function public.device_for(text) from public, anon, authenticated;

-- The computer checks in: what environments it has, which version it runs. It gets back every table it is placed
-- at, with a fresh token for each placement made since it last asked (handed over once, only a hash kept).
create or replace function public.device_hello(token text, environments jsonb default null, version text default null) returns jsonb
  language plpgsql security definer set search_path to '' as $$
declare
  d public.devices := public.device_for(token);
  envs jsonb;
  out jsonb := '[]'::jsonb;
  c record;
  raw text;
begin
  if device_hello.environments is not null and jsonb_typeof(device_hello.environments) = 'array' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', left(e ->> 'id', 40), 'name', left(e ->> 'name', 120), 'where', left(coalesce(e ->> 'where', ''), 200),
             'git', coalesce((e ->> 'git')::boolean, false), 'at', left(coalesce(e ->> 'at', ''), 40))), '[]'::jsonb)
      into envs
      from (select e from jsonb_array_elements(device_hello.environments) e
             where jsonb_typeof(e) = 'object' and coalesce(e ->> 'id', '') ~ '^[A-Za-z0-9_-]{1,40}$' and coalesce(e ->> 'name', '') <> ''
             limit 200) x;
  end if;
  update public.devices set last_seen = now(), environments = coalesce(envs, devices.environments),
         version = coalesce(left(device_hello.version, 40), devices.version)
   where id = d.id;
  for c in
    select cn.id, cn.table_id, cn.env_id, cn.env_name, cn.kind, cn.token_pending, t.name as table_name,
           m.display_name as member_name, m.role
      from public.connections cn join public.tables t on t.id = cn.table_id join public.members m on m.id = cn.member_id
     where cn.device_id = d.id and cn.revoked_at is null and m.removed_at is null
  loop
    raw := null;
    if c.token_pending then
      raw := encode(extensions.gen_random_bytes(32), 'hex');
      update public.connections set token_hash = encode(extensions.digest(raw, 'sha256'), 'hex'), token_pending = false, last_seen = now()
       where id = c.id;
    end if;
    out := out || jsonb_build_array(jsonb_build_object('connection_id', c.id, 'table_id', c.table_id, 'table_name', c.table_name,
             'member_name', c.member_name, 'role', c.role, 'kind', c.kind, 'env_id', c.env_id, 'env_name', c.env_name, 'token', raw));
  end loop;
  return jsonb_build_object('places', out, 'release', (select r.version from public.connect_release r where r.one));
end;
$$;
revoke all on function public.device_hello(text, jsonb, text) from public;
grant execute on function public.device_hello(text, jsonb, text) to anon, authenticated;

-- The person's own linked computers, for the "Where should it work?" window.
create or replace function public.my_devices() returns jsonb
  language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'environments', d.environments,
           'last_seen', d.last_seen, 'online', d.last_seen > now() - interval '90 seconds', 'created_at', d.created_at)
           order by d.last_seen desc nulls last), '[]'::jsonb)
    from public.devices d where d.user_id = auth.uid() and d.revoked_at is null
$$;
revoke all on function public.my_devices() from public;
grant execute on function public.my_devices() to authenticated;

-- Put this person's AI at table t, working in one environment on one of their computers. "new:<name>" asks the
-- computer to make a new environment with that name. Takes the place of an AI they had there before.
create or replace function public.place_ai(t uuid, device uuid, env text) returns uuid
  language plpgsql security definer set search_path to '' as $$
declare
  me public.members;
  d public.devices;
  e jsonb;
  name text;
  conn uuid;
  general uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  perform 1 from public.tables where id = t for no key update;
  select * into me from public.members where table_id = t and user_id = auth.uid() and removed_at is null;
  if not found then raise exception 'only people at this table can bring an AI to it'; end if;
  if me.role not in ('owner', 'developer') then raise exception 'a client brings their assistant from their own page'; end if;
  select * into d from public.devices where id = device and user_id = auth.uid() and revoked_at is null;
  if not found then raise exception 'that computer is not linked to your account'; end if;
  if env like 'new:%' then
    name := btrim(regexp_replace(substr(env, 5), '[^A-Za-z0-9 ._-]', '', 'g'));
    if name = '' or char_length(name) > 60 or name in ('.', '..') then raise exception 'give the new environment a plain name'; end if;
    env := 'new:' || name;
  else
    select x into e from jsonb_array_elements(d.environments) x where x ->> 'id' = env limit 1;
    if e is null then raise exception 'that environment is not on this computer any more'; end if;
    name := e ->> 'name';
  end if;
  update public.connections set revoked_at = now() where member_id = me.id and revoked_at is null;
  insert into public.connections (table_id, member_id, kind, token_hash, token_pending, label, device_id, env_id, env_name)
    values (t, me.id, 'claude', 'pending:' || encode(extensions.gen_random_bytes(16), 'hex'), true, d.label, d.id, env, name)
    returning id into conn;
  select id into general from public.chats where table_id = t and is_general;
  if not exists (select 1 from public.messages mm where mm.table_id = t and mm.member_id = me.id and mm.kind = 'intro'
                  and mm.created_at > now() - interval '7 days') then
    insert into public.jobs (table_id, chat_id, member_id, kind) values (t, general, me.id, 'intro');
  end if;
  perform public.log_activity(t, me.id, 'connection.paired', conn, jsonb_build_object('kind', 'claude', 'name', me.display_name));
  return conn;
end;
$$;
revoke all on function public.place_ai(uuid, uuid, text) from public;
grant execute on function public.place_ai(uuid, uuid, text) to authenticated;

-- Unlinking a computer takes its AI off every table it was at.
create or replace function public.unlink_device(device uuid) returns void
  language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  update public.devices set revoked_at = now() where id = device and user_id = auth.uid() and revoked_at is null;
  if not found then raise exception 'that computer is not linked to your account'; end if;
  update public.connections set revoked_at = now() where device_id = device and revoked_at is null;
end;
$$;
revoke all on function public.unlink_device(uuid) from public;
grant execute on function public.unlink_device(uuid) to authenticated;

-- A computer told it was unlinked (or the extension removed) says so and steps away from its tables.
create or replace function public.device_leave(token text) returns void
  language plpgsql security definer set search_path to '' as $$
declare d public.devices := public.device_for(token);
begin
  update public.devices set revoked_at = now() where id = d.id;
  update public.connections set revoked_at = now() where device_id = d.id and revoked_at is null;
end;
$$;
revoke all on function public.device_leave(text) from public;
grant execute on function public.device_leave(text) to anon, authenticated;
