-- Migration candidate ONLY. Apply to the already-reviewed native Preprod
-- database after project/signer/role review; does not create accounts or roles.
do $$
begin
 if (select count(*) from pg_tables where schemaname='dyad_native' and tablename in ('sessions','bindings'))<>2 or
    (select count(*) from pg_roles where rolname='dyad_native_runtime' and not rolcanlogin and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)<>1 then
  raise exception 'unexpected native database prerequisite';
 end if;
 if to_regclass('dyad_native.passkey_credentials') is not null or to_regclass('dyad_native.passkey_flows') is not null then
  raise exception 'passkey migration already present';
 end if;
end $$;
create table dyad_native.passkey_credentials (
 credential_id text primary key check(length(credential_id) between 2 and 1366 and credential_id ~ '^[A-Za-z0-9_-]+$'),
 subject text not null, address text not null,
 public_key text not null check(length(public_key) between 2 and 4096 and public_key ~ '^[A-Za-z0-9_-]+$'),
 counter bigint not null check(counter between 0 and 4294967295),
 multi_device boolean not null,
 backup_state boolean not null check(not backup_state or multi_device),
 prf_salt text not null check(prf_salt ~ '^[0-9a-f]{64}$'),
 envelope jsonb not null check(jsonb_typeof(envelope)='object' and octet_length(envelope::text)<6000),
 created_at bigint not null check(created_at between 1 and 9007199254740991),
 foreign key(subject,address) references dyad_native.bindings(subject,address),
 check(envelope ?& array['version','subject','address','credentialId','rpId','prfSalt','hkdfSalt','iv','ciphertext'] and envelope - array['version','subject','address','credentialId','rpId','prfSalt','hkdfSalt','iv','ciphertext'] = '{}'::jsonb and envelope->>'subject' is not null and envelope->>'subject'=subject and envelope->>'address' is not null and envelope->>'address'=address and envelope->>'credentialId' is not null and envelope->>'credentialId'=credential_id and envelope->>'prfSalt' is not null and envelope->>'prfSalt'=prf_salt and envelope->>'rpId' is not null and envelope->>'rpId'='dyad-native-wallet-preprod.vercel.app' and jsonb_typeof(envelope->'version')='number' and envelope->>'version'='2' and envelope->>'hkdfSalt' is not null and envelope->>'hkdfSalt' ~ '^[0-9a-f]{64}$' and envelope->>'iv' is not null and envelope->>'iv' ~ '^[0-9a-f]{24}$' and envelope->>'ciphertext' is not null and envelope->>'ciphertext' ~ '^[0-9a-f]{96}$')
);
create index passkey_credentials_subject on dyad_native.passkey_credentials(subject);
create table dyad_native.passkey_flows (
 id text primary key check(id ~ '^[A-Za-z0-9_-]{43}$'),
 subject text not null, session_id text not null, origin text not null check(origin='https://dyad-native-wallet-preprod.vercel.app'),
 phase text not null check(phase in ('register-create','register-assert','unlock','unlock-prove')),
 challenge text not null check(challenge ~ '^[A-Za-z0-9_-]{43}$'),
 prf_salt text not null check(prf_salt ~ '^[0-9a-f]{64}$'),
 expires bigint not null check(expires between 1 and 9007199254740991),
 credential_id text check(length(credential_id) between 2 and 1366 and credential_id ~ '^[A-Za-z0-9_-]+$'),
 public_key text check(length(public_key) between 2 and 4096 and public_key ~ '^[A-Za-z0-9_-]+$'),
 counter bigint check(counter between 0 and 4294967295),
 multi_device boolean, backup_state boolean check(not backup_state or multi_device),
 address text check(address ~ '^00[0-9a-f]{112}$'),
 envelope_digest text check(envelope_digest ~ '^[0-9a-f]{64}$'),
 foreign key(session_id,subject,origin) references dyad_native.sessions(session_id,subject,origin) on delete cascade,
 check((phase='register-create' and credential_id is null and public_key is null and counter is null and multi_device is null and backup_state is null and address is null and envelope_digest is null) or
 (phase='register-assert' and credential_id is not null and public_key is not null and counter is not null and multi_device is not null and backup_state is not null and address is null and envelope_digest is null) or
 (phase='unlock' and credential_id is not null and public_key is null and counter is null and multi_device is null and backup_state is null and address is not null and envelope_digest is null) or
 (phase='unlock-prove' and credential_id is not null and public_key is null and counter is null and multi_device is null and backup_state is null and address is not null and envelope_digest is not null))
);
create index passkey_flows_expiry on dyad_native.passkey_flows(expires);
create index passkey_flows_subject on dyad_native.passkey_flows(subject);
revoke all on dyad_native.passkey_credentials,dyad_native.passkey_flows from public;
revoke all on dyad_native.passkey_credentials,dyad_native.passkey_flows from dyad_native_runtime,dyad_native_login;
do $$
declare r text;
begin
 foreach r in array array['anon','authenticated','service_role'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on dyad_native.passkey_credentials,dyad_native.passkey_flows from %I',r);
  end if;
 end loop;
end $$;
alter table dyad_native.passkey_credentials enable row level security;
alter table dyad_native.passkey_credentials force row level security;
alter table dyad_native.passkey_flows enable row level security;
alter table dyad_native.passkey_flows force row level security;
create policy native_passkeys_runtime on dyad_native.passkey_credentials to dyad_native_runtime using (true) with check (true);
create policy native_passkey_flows_runtime on dyad_native.passkey_flows to dyad_native_runtime using (true) with check (true);
grant select,insert,update(counter,backup_state) on dyad_native.passkey_credentials to dyad_native_runtime;
grant select,insert,delete on dyad_native.passkey_flows to dyad_native_runtime;
-- No credential deletion, immutable owner/address/public key/envelope, no wider
-- auth or journal privileges. No schema application in this source patch.
