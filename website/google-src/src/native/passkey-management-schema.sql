-- Additive recovery management only. Existing encrypted credentials and
-- bindings are immutable; revocation is an append-only tombstone.
do $$
begin
 if to_regclass('dyad_native.passkey_credentials') is null or to_regclass('dyad_native.passkey_flows') is null or
 (select count(*) from pg_roles where rolname='dyad_native_runtime' and not rolcanlogin and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)<>1 or
 to_regclass('dyad_native.passkey_recoveries') is not null or to_regclass('dyad_native.passkey_revocations') is not null or to_regclass('dyad_native.passkey_session_proofs') is not null or to_regclass('dyad_native.passkey_revoke_flows') is not null then raise exception 'unexpected recovery prereq';end if;
end $$;
alter table dyad_native.passkey_credentials add constraint passkey_credential_owner_unique unique(credential_id,subject,address);
create table dyad_native.passkey_recoveries (
 credential_id text primary key,subject text not null,address text not null,
 verified_at bigint not null check(verified_at between 1 and 9007199254740991),
 foreign key(credential_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address)
);
create index passkey_recoveries_subject on dyad_native.passkey_recoveries(subject);
create table dyad_native.passkey_revocations (
 credential_id text primary key,subject text not null,address text not null,authorizer_id text not null,
 state_version text not null check(state_version ~ '^[0-9a-f]{64}$'),
 proof_version text unique not null check(proof_version ~ '^[A-Za-z0-9_-]{43}$'),
 revoked_at bigint not null check(revoked_at between 1 and 9007199254740991),
 check(credential_id<>authorizer_id),
 foreign key(credential_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address),
 foreign key(authorizer_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address),
 foreign key(authorizer_id) references dyad_native.passkey_recoveries(credential_id)
);
create index passkey_revocations_subject on dyad_native.passkey_revocations(subject);
create table dyad_native.passkey_session_proofs (
 session_id text primary key,subject text not null,origin text not null,address text not null,credential_id text not null,
 proof_version text unique not null check(proof_version ~ '^[A-Za-z0-9_-]{43}$'),
 proved_at bigint not null check(proved_at between 1 and 9007199254740991),
 expires bigint not null check(expires>proved_at and expires<=proved_at+120000),
 foreign key(session_id,subject,origin) references dyad_native.sessions(session_id,subject,origin) on delete cascade,
 foreign key(credential_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address),
 foreign key(credential_id) references dyad_native.passkey_recoveries(credential_id)
);
create table dyad_native.passkey_revoke_flows (
 id text primary key check(id ~ '^[A-Za-z0-9_-]{43}$'),
 subject text not null,session_id text not null,origin text not null check(origin='https://dyad-native-wallet-preprod.vercel.app'),
 phase text not null check(phase in ('revoke-assert','revoke-prove')),
 challenge text not null check(challenge ~ '^[A-Za-z0-9_-]{43}$'),prf_salt text not null check(prf_salt ~ '^[0-9a-f]{64}$'),
 expires bigint not null check(expires between 1 and 9007199254740991),
 credential_id text not null,target_id text not null,address text not null,
 state_version text not null check(state_version ~ '^[0-9a-f]{64}$'),
 envelope_digest text check(envelope_digest ~ '^[0-9a-f]{64}$'),
 check(credential_id<>target_id),
 check((phase='revoke-assert' and envelope_digest is null) or (phase='revoke-prove' and envelope_digest is not null)),
 foreign key(session_id,subject,origin) references dyad_native.sessions(session_id,subject,origin) on delete cascade,
 foreign key(credential_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address),
 foreign key(target_id,subject,address) references dyad_native.passkey_credentials(credential_id,subject,address)
);
create index passkey_revoke_flows_expiry on dyad_native.passkey_revoke_flows(expires);
create index passkey_revoke_flows_subject on dyad_native.passkey_revoke_flows(subject);
do $$
declare t text;r text;
begin
 foreach t in array array['passkey_recoveries','passkey_revocations','passkey_session_proofs','passkey_revoke_flows'] loop
  execute format('revoke all on dyad_native.%I from public,dyad_native_runtime,dyad_native_login',t);
  foreach r in array array['anon','authenticated','service_role'] loop
   if exists(select 1 from pg_roles where rolname=r) then execute format('revoke all on dyad_native.%I from %I',t,r);end if;
  end loop;
  execute format('alter table dyad_native.%I enable row level security',t);
  execute format('alter table dyad_native.%I force row level security',t);
  execute format('create policy native_passkey_management on dyad_native.%I to dyad_native_runtime using (true) with check(true)',t);
 end loop;
end $$;
grant select,insert on dyad_native.passkey_recoveries,dyad_native.passkey_revocations to dyad_native_runtime;
grant select,insert,delete on dyad_native.passkey_session_proofs,dyad_native.passkey_revoke_flows to dyad_native_runtime;
-- Permanent database tombstone visibility even if an older passkey runtime
-- is accidentally served or the management UI flag is rolled back.
alter policy native_passkeys_runtime on dyad_native.passkey_credentials
 using (not exists(select 1 from dyad_native.passkey_revocations v where v.credential_id=passkey_credentials.credential_id))
 with check(not exists(select 1 from dyad_native.passkey_revocations v where v.credential_id=passkey_credentials.credential_id));
