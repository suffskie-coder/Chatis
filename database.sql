create table profiles(id uuid primary key references auth.users on delete cascade, username text unique not null check (username ~ '^[a-z0-9]{5,8}$'));
create table secrets(username text primary key references profiles(username) on delete cascade, pin_hash text not null, fails int not null default 0, locked_until timestamptz);
create table messages(id bigint generated always as identity primary key, sender uuid not null references profiles, receiver uuid not null references profiles, body text not null check (char_length(body) between 1 and 2000), created_at timestamptz not null default now(), check (sender <> receiver));
create table blocks(blocker uuid references profiles, blocked uuid references profiles, primary key(blocker, blocked));
create table reports(id bigint generated always as identity primary key, reporter uuid not null references profiles, reported uuid not null references profiles, reason text check (char_length(reason) <= 500), created_at timestamptz default now());

alter table profiles enable row level security;
alter table secrets enable row level security;
alter table messages enable row level security;
alter table blocks enable row level security;
alter table reports enable row level security;

create function is_blocked(a uuid, b uuid) returns boolean language sql security definer set search_path = public as
$$ select exists(select 1 from blocks where (blocker=a and blocked=b) or (blocker=b and blocked=a)) $$;

create function find_user(u text) returns table(id uuid, username text) language sql security definer set search_path = public as
$$ select id, username from profiles where username = u and id <> auth.uid() $$;

create function take_attempt(u text) returns text language plpgsql security definer set search_path = public as $$
declare r secrets;
begin
  select * into r from secrets where username = u for update;
  if not found then return null; end if;
  if r.locked_until > now() then return 'LOCKED'; end if;
  update secrets set fails = case when r.fails >= 4 then 0 else r.fails + 1 end,
    locked_until = case when r.fails >= 4 then now() + interval '15 minutes' end where username = u;
  return r.pin_hash;
end $$;
revoke execute on function take_attempt(text) from public, anon, authenticated;
grant execute on function take_attempt(text) to service_role;

create policy p1 on profiles for select to authenticated using (id = auth.uid() or exists(select 1 from messages m where m.sender = profiles.id or m.receiver = profiles.id));
create policy m1 on messages for select to authenticated using (auth.uid() in (sender, receiver));
create policy m2 on messages for insert to authenticated with check (sender = auth.uid() and not is_blocked(sender, receiver));
create policy b1 on blocks for all to authenticated using (blocker = auth.uid()) with check (blocker = auth.uid());
create policy r1 on reports for insert to authenticated with check (reporter = auth.uid());

grant select on profiles to authenticated;
grant select, insert on messages to authenticated;
grant select, insert, delete on blocks to authenticated;
grant insert on reports to authenticated;
grant all on profiles, secrets to service_role;

alter publication supabase_realtime add table messages;
