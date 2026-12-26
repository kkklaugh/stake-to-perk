-- Independently provisioned native Preprod DB only. The owner applying this
-- migration must verify expected project identity, empty target namespace and
-- no pre-existing role. Existing roles or schema are a hard failure.
do $$
begin
 if exists(select 1 from pg_namespace where nspname='dyad_native') or
    exists(select 1 from pg_roles where rolname in ('dyad_native_runtime','dyad_native_login')) then
  raise exception 'native wallet namespace/roles already exist';
 end if;
end $$;
create schema dyad_native;
create role dyad_native_runtime nologin noinherit;
create role dyad_native_login nologin inherit;
grant dyad_native_runtime to dyad_native_login with inherit true, set false, admin false;
do $$
begin
 if (select count(*) from pg_roles where rolname in ('dyad_native_runtime','dyad_native_login') and not rolcanlogin and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls and rolinherit=(rolname='dyad_native_login'))<>2 then
  raise exception 'unexpected native runtime role flags';
 end if;
 if exists(select 1 from pg_auth_members m join pg_roles member on member.oid=m.member join pg_roles granted on granted.oid=m.roleid where member.rolname in ('dyad_native_runtime','dyad_native_login') and not(member.rolname='dyad_native_login' and granted.rolname='dyad_native_runtime' and m.inherit_option and not m.set_option and not m.admin_option)) or
 not exists(select 1 from pg_auth_members m join pg_roles member on member.oid=m.member join pg_roles granted on granted.oid=m.roleid where member.rolname='dyad_native_login' and granted.rolname='dyad_native_runtime' and m.inherit_option and not m.set_option and not m.admin_option) then
  raise exception 'unexpected native runtime role membership';
 end if;
end $$;
revoke all on schema dyad_native from public;
create table dyad_native.flows (
 id text primary key check(id ~ '^[0-9a-f]{64}$'), browser_hash text not null check(browser_hash ~ '^[0-9a-f]{64}$'), origin text not null check(origin='https://dyad-native-wallet-preprod.vercel.app'),
 nonce text not null check(nonce ~ '^[a-zA-Z0-9_-]{43}$'), verifier text not null check(verifier ~ '^[a-zA-Z0-9_-]{43}$'), expires bigint not null check(expires>0 and expires<=9007199254740991)
);
create table dyad_native.sessions (
 bearer_hash text primary key check(bearer_hash ~ '^[0-9a-f]{64}$'), session_id text unique not null check(session_id ~ '^[a-zA-Z0-9_-]{43}$'), subject text not null check(subject ~ '^[a-zA-Z0-9_-]{43}$'),
 origin text not null check(origin='https://dyad-native-wallet-preprod.vercel.app'), expires bigint not null check(expires>0 and expires<=9007199254740991), unique(session_id,subject,origin)
);
create table dyad_native.bindings (
 subject text primary key check(subject ~ '^[a-zA-Z0-9_-]{43}$'), address text unique not null check(address ~ '^00[0-9a-f]{112}$'), unique(subject,address)
);
create table dyad_native.challenges (
 nonce text primary key check(nonce ~ '^[a-zA-Z0-9_-]{43}$'), subject text not null check(subject ~ '^[a-zA-Z0-9_-]{43}$'), session_id text not null,
 origin text not null check(origin='https://dyad-native-wallet-preprod.vercel.app'), address text not null check(address ~ '^00[0-9a-f]{112}$'), expires bigint not null check(expires>0 and expires<=9007199254740991),
 foreign key(session_id,subject,origin) references dyad_native.sessions(session_id,subject,origin) on delete cascade
);
create table dyad_native.signing_journal (
 address text primary key, subject text not null, hash text not null check(hash ~ '^[0-9a-f]{64}$'),
 unsigned_cbor text not null check(length(unsigned_cbor)<=90000 and unsigned_cbor ~ '^([a-f0-9]{2})+$'), attempted boolean not null default false,
 foreign key(subject,address) references dyad_native.bindings(subject,address)
);
create table dyad_native.signing_terminal (
 address text not null, subject text not null, hash text not null check(hash ~ '^[0-9a-f]{64}$'),
 terminal text not null check(terminal in ('confirmed','confirmed-invalid','expired-unconfirmed')),
 primary key(address,hash), foreign key(subject,address) references dyad_native.bindings(subject,address)
);
revoke all on all tables in schema dyad_native from public;
revoke all on all sequences in schema dyad_native from public;
revoke all on all functions in schema dyad_native from public;
alter default privileges in schema dyad_native revoke all on tables from public;
alter default privileges in schema dyad_native revoke all on sequences from public;
alter default privileges in schema dyad_native revoke all on functions from public;
do $$
declare r text; t text;
begin
 foreach r in array array['anon','authenticated','service_role'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on schema dyad_native from %I',r);
   execute format('revoke all on all tables in schema dyad_native from %I',r);
   execute format('revoke all on all sequences in schema dyad_native from %I',r);
   execute format('revoke all on all functions in schema dyad_native from %I',r);
   execute format('alter default privileges in schema dyad_native revoke all on tables from %I',r);
   execute format('alter default privileges in schema dyad_native revoke all on sequences from %I',r);
   execute format('alter default privileges in schema dyad_native revoke all on functions from %I',r);
  end if;
 end loop;
 foreach t in array array['flows','sessions','bindings','challenges','signing_journal','signing_terminal'] loop
  execute format('alter table dyad_native.%I enable row level security',t);
  execute format('alter table dyad_native.%I force row level security',t);
  -- All application subject scoping is server-side with prepared predicates;
  -- only the private runtime role may read/write any row, and SQL grants
  -- separately restrict verbs (e.g. immutable bindings).
  execute format('create policy native_private_runtime on dyad_native.%I to dyad_native_runtime using (true) with check (true)',t);
 end loop;
end $$;
grant usage on schema dyad_native to dyad_native_runtime;
grant select,insert,delete on dyad_native.flows,dyad_native.sessions,dyad_native.challenges to dyad_native_runtime;
grant select,insert on dyad_native.bindings,dyad_native.signing_journal,dyad_native.signing_terminal to dyad_native_runtime;
grant update(attempted) on dyad_native.signing_journal to dyad_native_runtime;
grant delete on dyad_native.signing_journal to dyad_native_runtime;
-- No login enabled yet. Owner may assign independently generated password,
-- with exact project pooler TLS verification, only after review/authorization.
